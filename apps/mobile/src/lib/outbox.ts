/**
 * Offline upload queue ("outbox") + sync engine.
 *
 * Every session upload and pain entry is written to a local SQLite table
 * FIRST (see `getDb` in db.ts), then pushed to the API. Failed sends stay
 * queued and are retried on the next trigger:
 *   - immediately after each enqueue
 *   - when the app returns to the foreground (AppState 'active')
 *   - when connectivity is regained (@react-native-community/netinfo)
 *
 * Design notes / limitations:
 * - Ordering is FIFO by row id. A failed send does not block later rows
 *   (ordering is only guaranteed per logical stream anyway).
 * - Network-level failures (ApiError status 0) abort the whole pass so a
 *   dead connection doesn't inflate attempt counters; HTTP failures mark
 *   just that row and the pass continues.
 * - Back-off is "exponential-ish": after a pass with failures, the next
 *   auto-sync is delayed by 15s * 2^failedPasses (capped at 10 min).
 * - Rows reaching MAX_ATTEMPTS are skipped by auto-sync (dead-lettered)
 *   but kept on device and still counted by `pendingCount`; a manual
 *   `retryAll()` resets their attempts.
 * - Idempotency: each payload carries a client-generated
 *   `client_request_id`. The API currently ignores/does not dedupe on it,
 *   so a retry after an ambiguous timeout can double-post — mitigated by
 *   treating any 2xx as done and by the fact that only a dropped
 *   connection mid-request can produce that state.
 */
import { AppState } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

import { getDb } from './db';
import {
  ApiError,
  createDosageRequest,
  createPainEntry,
  createSession,
  uploadSessionRecording,
  type DosageRequestCreate,
  type PainEntryCreate,
  type SessionCreate,
  type SessionRecordingCreate,
} from './client';
import { hasRecordingUploadConsent, setRecordingUploadConsent } from './consent';
import {
  getRecordingUpload,
  markRecordingSaved,
  markRecordingUploaded,
  noteSessionSynced,
  readSessionRecording,
  setRecordingUploadStatus,
} from './recordingUpload';
import {
  listSessionRecordings,
  sessionIdFromRecordingFileName,
  sessionRecordingFile,
  type RecordedSession,
} from './sessionRecorder';

export type OutboxKind = 'session' | 'pain' | 'consent' | 'session_recording' | 'dosage_request';

export interface OutboxRecord {
  id: number;
  kind: OutboxKind;
  /** JSON-serialized request body (includes client_request_id). */
  payload: string;
  created_at: number;
  attempts: number;
  last_error: string | null;
}

/** Storage abstraction so tests can drive the engine from memory. */
export interface OutboxStore {
  insert(kind: OutboxKind, payload: string, createdAt: number): Promise<number>;
  list(): Promise<OutboxRecord[]>;
  remove(id: number): Promise<void>;
  /** Rewrite a queued row's payload (used to amend a deferred record). */
  updatePayload(id: number, payload: string): Promise<void>;
  markAttempt(id: number, error: string): Promise<void>;
  resetAttempts(): Promise<void>;
  count(): Promise<number>;
}

/** Sender invoked for each queued record, keyed by kind. */
export type OutboxSender = (payload: unknown) => Promise<unknown>;

const MAX_ATTEMPTS = 8;
const BASE_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 10 * 60_000;

/**
 * Sender return sentinel: keep the row queued WITHOUT consuming an attempt
 * or counting the pass as failed. Used when a send is impossible right now
 * but may succeed later (e.g. a recording waiting on a consent grant that
 * hasn't reached the server yet).
 */
export const OUTBOX_DEFER: unique symbol = Symbol('outbox.defer');

/** Exported so callers can key side artifacts (e.g. session recordings)
 * to the id that lands on the uploaded row. */
export function newClientRequestId(): string {
  return `crid_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isNetworkError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 0;
}

// --- SQLite-backed store -------------------------------------------------------

/** OutboxStore on top of the app's SQLite database. */
export class SqliteOutboxStore implements OutboxStore {
  async insert(kind: OutboxKind, payload: string, createdAt: number): Promise<number> {
    const db = await getDb();
    const result = await db.runAsync(
      'INSERT INTO outbox (kind, payload, created_at, attempts) VALUES (?, ?, ?, 0)',
      [kind, payload, createdAt],
    );
    return result.lastInsertRowId;
  }

  async list(): Promise<OutboxRecord[]> {
    const db = await getDb();
    return db.getAllAsync<OutboxRecord>(
      'SELECT id, kind, payload, created_at, attempts, last_error FROM outbox ORDER BY id ASC',
    );
  }

  async remove(id: number): Promise<void> {
    const db = await getDb();
    await db.runAsync('DELETE FROM outbox WHERE id = ?', [id]);
  }

  async updatePayload(id: number, payload: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE outbox SET payload = ? WHERE id = ?', [payload, id]);
  }

  async markAttempt(id: number, error: string): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?', [
      error,
      id,
    ]);
  }

  async resetAttempts(): Promise<void> {
    const db = await getDb();
    await db.runAsync('UPDATE outbox SET attempts = 0, last_error = NULL');
  }

  async count(): Promise<number> {
    const db = await getDb();
    const rows = await db.getAllAsync<{ n: number }>('SELECT COUNT(*) AS n FROM outbox');
    return rows[0]?.n ?? 0;
  }
}

// --- in-memory store (tests) ----------------------------------------------------

export class MemoryOutboxStore implements OutboxStore {
  private rows: OutboxRecord[] = [];
  private nextId = 1;

  insert(kind: OutboxKind, payload: string, createdAt: number): Promise<number> {
    const id = this.nextId++;
    this.rows.push({
      id,
      kind,
      payload,
      created_at: createdAt,
      attempts: 0,
      last_error: null,
    });
    return Promise.resolve(id);
  }

  list(): Promise<OutboxRecord[]> {
    return Promise.resolve([...this.rows].sort((a, b) => a.id - b.id));
  }

  remove(id: number): Promise<void> {
    this.rows = this.rows.filter((r) => r.id !== id);
    return Promise.resolve();
  }

  updatePayload(id: number, payload: string): Promise<void> {
    const row = this.rows.find((r) => r.id === id);
    if (row) row.payload = payload;
    return Promise.resolve();
  }

  markAttempt(id: number, error: string): Promise<void> {
    const row = this.rows.find((r) => r.id === id);
    if (row) {
      row.attempts += 1;
      row.last_error = error;
    }
    return Promise.resolve();
  }

  resetAttempts(): Promise<void> {
    for (const row of this.rows) {
      row.attempts = 0;
      row.last_error = null;
    }
    return Promise.resolve();
  }

  count(): Promise<number> {
    return Promise.resolve(this.rows.length);
  }
}

// --- sync engine -----------------------------------------------------------------

interface SyncEngineOptions {
  store: OutboxStore;
  senders: Record<OutboxKind, OutboxSender>;
  /** Optional connectivity probe — return false to skip a pass entirely. */
  isOnline?: () => Promise<boolean>;
  now?: () => number;
}

export class SyncEngine {
  private readonly store: OutboxStore;
  private readonly senders: Record<OutboxKind, OutboxSender>;
  private readonly isOnline?: () => Promise<boolean>;
  private readonly now: () => number;
  private running: Promise<Map<number, unknown>> | null = null;
  private failedPasses = 0;
  private nextAllowedSyncAt = 0;
  private readonly listeners = new Set<() => void>();

  constructor(options: SyncEngineOptions) {
    this.store = options.store;
    this.senders = options.senders;
    this.isOnline = options.isOnline;
    this.now = options.now ?? Date.now;
  }

  /** Subscribe to queue changes (enqueue, remove, attempt). */
  addListener(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  pendingCount(): Promise<number> {
    return this.store.count();
  }

  /**
   * Persist a record locally FIRST, then kick off a sync pass
   * (fire-and-forget — the record is safe on disk either way).
   */
  async enqueue(kind: OutboxKind, body: object): Promise<number> {
    const payload = JSON.stringify({
      client_request_id: newClientRequestId(),
      ...body,
    });
    const id = await this.store.insert(kind, payload, this.now());
    this.emit();
    void this.sync();
    return id;
  }

  /**
   * Enqueue + wait for the immediate sync attempt. Resolves with the
   * sender's parsed response when the upload succeeded right away, or
   * `null` when the record stayed queued (offline / failure).
   */
  async enqueueAndSync(kind: OutboxKind, body: object): Promise<unknown> {
    const payload = JSON.stringify({
      client_request_id: newClientRequestId(),
      ...body,
    });
    const id = await this.store.insert(kind, payload, this.now());
    this.emit();
    // `force`: explicit user-initiated writes bypass the failure back-off.
    const results = await this.sync({ onlyId: id, force: true });
    if (results.has(id)) return results.get(id);
    // The row may have been sent by a concurrent pass — if it's gone from
    // the store it synced (result unknown → sentinel).
    const remaining = await this.store.list();
    return remaining.some((row) => row.id === id) ? null : { syncedRemotely: true };
  }

  /**
   * Persist a record locally WITHOUT kicking a sync pass. Used when the
   * payload may still be amended before it goes out (the post-session
   * difficulty prompt lands inside the session's summary blob). The row is
   * durable immediately — a later automatic trigger still ships it — but
   * callers push it on demand via {@linkcode syncQueuedRow}.
   */
  async enqueueDeferred(kind: OutboxKind, body: object): Promise<number> {
    const payload = JSON.stringify({
      client_request_id: newClientRequestId(),
      ...body,
    });
    const id = await this.store.insert(kind, payload, this.now());
    this.emit();
    return id;
  }

  /**
   * Shallow-merge `patch` into a still-queued row's payload. Returns false
   * when the row is already gone (synced or removed) — nothing to amend.
   */
  async updateQueuedPayload(id: number, patch: object): Promise<boolean> {
    const rows = await this.store.list();
    const row = rows.find((entry) => entry.id === id);
    if (!row) return false;
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.payload) as Record<string, unknown>;
    } catch {
      return false;
    }
    await this.store.updatePayload(id, JSON.stringify({ ...payload, ...patch }));
    this.emit();
    return true;
  }

  /**
   * Force-sync one queued row (paired with {@linkcode enqueueDeferred}).
   * Resolves like {@linkcode enqueueAndSync}: the sender result when the
   * row synced this pass, `null` when it stayed queued, or
   * `{syncedRemotely: true}` when a concurrent pass already sent it.
   */
  async syncQueuedRow(id: number): Promise<unknown> {
    const results = await this.sync({ onlyId: id, force: true });
    if (results.has(id)) return results.get(id);
    const remaining = await this.store.list();
    return remaining.some((row) => row.id === id) ? null : { syncedRemotely: true };
  }

  /** Reset dead-lettered rows and run a pass now (manual "sync now"). */
  async retryAll(): Promise<void> {
    await this.store.resetAttempts();
    this.nextAllowedSyncAt = 0;
    await this.sync({ force: true });
  }

  /**
   * One sync pass over the queue, FIFO by id. Returns a map of row id →
   * sender result for the rows that synced successfully this pass. If a
   * pass is already in flight, waits for it and then runs a fresh one —
   * callers always see the final state of their records.
   */
  async sync(options: { onlyId?: number; force?: boolean } = {}): Promise<Map<number, unknown>> {
    if (this.running) {
      await this.running;
    }
    const sent = new Map<number, unknown>();
    if (!options.force && this.now() < this.nextAllowedSyncAt) return sent;
    const pass = this.runPass(options, sent);
    this.running = pass;
    try {
      return await pass;
    } finally {
      if (this.running === pass) this.running = null;
    }
  }

  private async runPass(
    options: { onlyId?: number },
    sent: Map<number, unknown>,
  ): Promise<Map<number, unknown>> {
    let anyFailure = false;
    try {
      if (this.isOnline && !(await this.isOnline())) return sent;
      const rows = await this.store.list();
      for (const row of rows) {
        if (options.onlyId !== undefined && row.id !== options.onlyId) continue;
        if (row.attempts >= MAX_ATTEMPTS) continue; // dead-lettered
        const sender = this.senders[row.kind];
        if (!sender) continue;
        try {
          const result = await sender(JSON.parse(row.payload));
          if (result === OUTBOX_DEFER) continue; // stays queued, no attempt burned
          await this.store.remove(row.id);
          sent.set(row.id, result);
          this.emit();
        } catch (error) {
          anyFailure = true;
          await this.store.markAttempt(
            row.id,
            error instanceof Error ? error.message : String(error),
          );
          this.emit();
          // A dead connection fails every remaining send too — stop the
          // pass so attempts aren't inflated for rows that never ran.
          if (isNetworkError(error)) break;
        }
      }
      return sent;
    } finally {
      if (anyFailure) {
        this.failedPasses += 1;
        const delay = Math.min(BASE_BACKOFF_MS * 2 ** (this.failedPasses - 1), MAX_BACKOFF_MS);
        this.nextAllowedSyncAt = this.now() + delay;
      } else {
        this.failedPasses = 0;
        this.nextAllowedSyncAt = 0;
      }
    }
  }
}

// --- session-recording uploads ----------------------------------------------------
//
// Recordings are keyed to the session upload's `client_request_id` but the
// POST path needs the session's SERVER id — so a 'session_recording' row is
// only enqueued once the session row has synced (see the wrapped `session`
// sender in getSyncEngine) and the file is known uploadable + consented.
// Payload shape: { client_request_id: <crid>, session_server_id: <uuid> }.

/** HTTP statuses that can never succeed on retry — drop the row. */
const RECORDING_PERMANENT_FAILURES = new Set([400, 404, 413, 422]);

/** True when a `session_recording` row for this session is already queued. */
async function isRecordingQueued(store: OutboxStore, sessionId: string): Promise<boolean> {
  const rows = await store.list();
  return rows.some((row) => {
    if (row.kind !== 'session_recording') return false;
    try {
      const payload = JSON.parse(row.payload) as { client_request_id?: unknown };
      return payload.client_request_id === sessionId;
    } catch {
      return false;
    }
  });
}

/**
 * Enqueue the recording for `sessionId` when every precondition holds:
 * file on disk, status pending, server session id known, and upload consent
 * currently granted. No-op otherwise — the sweep / consent-change paths
 * revisit it later. Exported for tests.
 */
export async function enqueueSessionRecordingIfReady(
  store: OutboxStore,
  syncEngine: SyncEngine,
  sessionId: string,
): Promise<boolean> {
  const meta = await getRecordingUpload(sessionId);
  if (!meta || meta.status !== 'pending' || !meta.sessionServerId) return false;
  if (!sessionRecordingFile(sessionId).exists) return false;
  // Never queue an upload without a live consent grant.
  if (!(await hasRecordingUploadConsent())) return false;
  if (await isRecordingQueued(store, sessionId)) return false;
  await syncEngine.enqueue('session_recording', {
    client_request_id: sessionId,
    session_server_id: meta.sessionServerId,
  });
  return true;
}

/**
 * Outbox sender for `session_recording` rows: reads the file named by the
 * payload's client_request_id and POSTs it verbatim.
 *  - 201/409 → mark uploaded, delete the local file (server has it).
 *  - 403     → DEFER: the consent record may not have landed server-side yet.
 *  - 4xx permanent (400/404/413/422) → drop the row, mark failed.
 *  - anything else → throw, normal outbox retry.
 */
export async function sendSessionRecording(payload: unknown): Promise<unknown> {
  const body = payload as { client_request_id?: unknown; session_server_id?: unknown };
  const sessionId = typeof body.client_request_id === 'string' ? body.client_request_id : null;
  const serverId = typeof body.session_server_id === 'string' ? body.session_server_id : null;
  if (!sessionId || !serverId) return { dropped: 'bad_payload' };

  const recording = await readSessionRecording(sessionId);
  if (!recording) {
    // A stray duplicate row must not clobber a terminal 'uploaded' record.
    const meta = await getRecordingUpload(sessionId);
    if (meta?.status !== 'uploaded') {
      await setRecordingUploadStatus(sessionId, 'failed', 'missing_or_corrupt_file');
    }
    return { dropped: 'missing_file' };
  }
  if (recording.uploadable !== true) {
    // Recorded while consent was off — must never leave the device.
    await setRecordingUploadStatus(sessionId, 'failed', 'not_uploadable');
    return { dropped: 'not_uploadable' };
  }
  // Re-check consent at upload time — the file's `uploadable` stamp alone
  // is never sufficient (it can be stale if the user revoked).
  if (!(await hasRecordingUploadConsent())) return OUTBOX_DEFER;

  try {
    // The generated SessionRecordingCreate wants index-signature frames;
    // RecordedSession serializes to exactly the expected wire shape.
    await uploadSessionRecording(serverId, recording as unknown as SessionRecordingCreate);
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.status === 403) return OUTBOX_DEFER;
    if (error.status !== 409) {
      if (RECORDING_PERMANENT_FAILURES.has(error.status)) {
        await setRecordingUploadStatus(sessionId, 'failed', `http_${error.status}`);
        return { dropped: 'permanent_failure' };
      }
      throw error; // network / 401 / 5xx → regular retry with attempts
    }
    // 409: the server already has this recording — treat as uploaded.
  }
  await markRecordingUploaded(sessionId);
  return { uploaded: true };
}

/**
 * Startup/resume sweep: enqueue an upload for every recording file whose
 * session has since synced. Covers the gap where the session POST resolved
 * but the app died before the recording row was enqueued. Consent-off or
 * non-uploadable files are never enqueued.
 */
export async function sweepSessionRecordings(
  syncEngine: SyncEngine = getSyncEngine(),
  store: OutboxStore = new SqliteOutboxStore(),
): Promise<number> {
  if (!(await hasRecordingUploadConsent())) return 0;
  let queued = 0;
  for (const file of listSessionRecordings()) {
    const sessionId = sessionIdFromRecordingFileName(file.name);
    if (await enqueueSessionRecordingIfReady(store, syncEngine, sessionId)) queued += 1;
  }
  return queued;
}

/** Drop every queued `session_recording` row (consent revoked). */
export async function purgeQueuedSessionRecordings(
  store: OutboxStore = new SqliteOutboxStore(),
): Promise<number> {
  const rows = await store.list();
  let removed = 0;
  for (const row of rows) {
    if (row.kind === 'session_recording') {
      await store.remove(row.id);
      removed += 1;
    }
  }
  return removed;
}

/** Called right after a recording file is written at session end. */
export async function onSessionRecordingSaved(recording: RecordedSession): Promise<void> {
  await markRecordingSaved(recording.sessionId, recording.uploadable);
  try {
    // The session row may already have synced (fast network) — if so this
    // enqueues the upload immediately; otherwise the session sender's
    // post-sync hook (or the next sweep) picks it up.
    await enqueueSessionRecordingIfReady(
      new SqliteOutboxStore(),
      getSyncEngine(),
      recording.sessionId,
    );
  } catch {
    // Enqueue hiccups are harmless — the sweep revisits the file.
  }
}

/**
 * Flip the recording-upload consent flag (local + best-effort server POST),
 * then reconcile queued uploads: a grant sweeps newly-eligible recordings
 * into the outbox; a revocation drops queued rows so nothing uploads while
 * consent is off.
 */
export async function updateRecordingUploadConsent(granted: boolean): Promise<void> {
  await setRecordingUploadConsent(granted);
  try {
    if (granted) await sweepSessionRecordings();
    else await purgeQueuedSessionRecordings();
  } catch {
    // Best-effort reconcile — the flag itself is the upload gate.
  }
}

// --- app singletons ---------------------------------------------------------------

let engine: SyncEngine | null = null;

/** The app's shared SyncEngine (SQLite store + real API senders). */
export function getSyncEngine(): SyncEngine {
  if (engine) return engine;
  const store = new SqliteOutboxStore();
  engine = new SyncEngine({
    store,
    senders: {
      session: async (payload) => {
        const session = await createSession(payload as SessionCreate);
        // The session's server id unlocks the recording upload — the file
        // is keyed to this payload's client_request_id. Covers the offline
        // path too: whenever the session eventually syncs, its recording
        // gets queued (even after a restart).
        const crid = (payload as { client_request_id?: unknown }).client_request_id;
        if (typeof crid === 'string') {
          try {
            await noteSessionSynced(crid, session.id);
            await enqueueSessionRecordingIfReady(store, getSyncEngine(), crid);
          } catch {
            // Recording bookkeeping must never fail the session upload.
          }
        }
        return session;
      },
      pain: (payload) => createPainEntry(payload as PainEntryCreate),
      consent: () => Promise.resolve(), // consent has its own pending-sync path
      session_recording: sendSessionRecording,
      // The patient_id rides in the payload (it's a path param, not a body
      // field); the rest of the payload is the DosageRequestCreate body —
      // including the outbox-stamped client_request_id.
      dosage_request: (payload) => {
        const { patient_id: patientId, ...body } = payload as DosageRequestCreate & {
          patient_id: string;
        };
        return createDosageRequest(patientId, body);
      },
    },
    isOnline: async () => {
      try {
        const state = await NetInfo.fetch();
        // null = unknown → try anyway; false = definitely offline.
        return state.isConnected !== false;
      } catch {
        return true;
      }
    },
  });
  return engine;
}

/**
 * Wire the automatic sync triggers: app foreground + connectivity regain.
 * Returns an unsubscribe function. Call once from the signed-in layout.
 */
export function startSyncTriggers(syncEngine: SyncEngine = getSyncEngine()): () => void {
  const appStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'active') void syncEngine.sync();
  });
  const netInfoSub = NetInfo.addEventListener((state) => {
    if (state.isConnected) void syncEngine.sync();
  });
  // Kick once on start — flushes anything left over from last session, and
  // queues any recording whose session synced while the app was away.
  void syncEngine.sync();
  void sweepSessionRecordings(syncEngine);
  return () => {
    appStateSub.remove();
    netInfoSub();
  };
}
