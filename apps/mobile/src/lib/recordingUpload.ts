/**
 * Session-recording upload bookkeeping.
 *
 * Recording files live under `<documents>/session-recordings/<crid>.json`
 * (see sessionRecorder.ts). Uploads can only run after the session row has
 * synced — the recording POST path takes the session's SERVER id while the
 * file is keyed to the session's `client_request_id` — so this module keeps
 * a small AsyncStorage map, per client_request_id:
 *
 *   { sessionServerId?, status: 'pending' | 'uploaded' | 'failed', error? }
 *
 * `noteSessionSynced` fills in the server id (called by the session sender
 * after a successful POST); `markRecordingSaved` records the file's
 * `uploadable` stamp (a file recorded without consent is `failed` /
 * local-only — it must never leave the device). The outbox wiring that
 * reads this map (senders, sweep, purge) lives in outbox.ts.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  listSessionRecordings,
  sessionIdFromRecordingFileName,
  sessionRecordingFile,
  type RecordedSession,
  type RecordingFileInfo,
} from './sessionRecorder';

export type RecordingUploadStatus = 'pending' | 'uploaded' | 'failed';

export interface RecordingUploadMeta {
  /** Server session uuid — known only once the session row has synced. */
  sessionServerId?: string;
  status: RecordingUploadStatus;
  /** Failure detail for the dev menu (`http_413`, `not_uploadable`, …). */
  error?: string;
}

/** One dev-menu row: a recording file (or a file-less terminal record). */
export interface RecordingUploadListEntry {
  /** The session upload's `client_request_id` — also the file stem. */
  sessionId: string;
  status: RecordingUploadStatus;
  error?: string;
  /** Null once the file was deleted (uploaded) or never written. */
  file: RecordingFileInfo | null;
}

const RECORDING_UPLOADS_KEY = 'rc.recordingUploads.v1';

async function readMap(): Promise<Record<string, RecordingUploadMeta>> {
  try {
    const raw = await AsyncStorage.getItem(RECORDING_UPLOADS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, RecordingUploadMeta>)
      : {};
  } catch {
    return {};
  }
}

async function writeMap(map: Record<string, RecordingUploadMeta>): Promise<void> {
  await AsyncStorage.setItem(RECORDING_UPLOADS_KEY, JSON.stringify(map));
}

export async function getRecordingUpload(sessionId: string): Promise<RecordingUploadMeta | null> {
  return (await readMap())[sessionId] ?? null;
}

/**
 * Called right after the recording file is written. `uploadable` is the
 * file's consent stamp — `false` recordings are marked `failed` up front so
 * neither the sweep nor the sender ever queues them.
 */
export async function markRecordingSaved(sessionId: string, uploadable: boolean): Promise<void> {
  const map = await readMap();
  const prev = map[sessionId];
  const next: RecordingUploadMeta = {
    status: uploadable ? 'pending' : 'failed',
  };
  if (prev?.sessionServerId) next.sessionServerId = prev.sessionServerId;
  if (!uploadable) next.error = 'not_uploadable';
  map[sessionId] = next;
  await writeMap(map);
}

/**
 * Called after a session upload resolves with its server id. Recorded for
 * every synced session — the sweep ignores entries with no file, and
 * `listRecordingUploads` hides file-less `pending` entries (session rows
 * without recordings would otherwise show up as noise).
 */
export async function noteSessionSynced(sessionId: string, sessionServerId: string): Promise<void> {
  const map = await readMap();
  const prev = map[sessionId];
  map[sessionId] = {
    ...prev,
    sessionServerId,
    status: prev?.status ?? 'pending',
  };
  await writeMap(map);
}

export async function setRecordingUploadStatus(
  sessionId: string,
  status: RecordingUploadStatus,
  error?: string,
): Promise<void> {
  const map = await readMap();
  const prev = map[sessionId];
  const next: RecordingUploadMeta = { ...prev, status };
  if (error) next.error = error;
  map[sessionId] = next;
  await writeMap(map);
}

/** 201/409 path: flag uploaded and delete the file (the server has it). */
export async function markRecordingUploaded(sessionId: string): Promise<void> {
  await setRecordingUploadStatus(sessionId, 'uploaded');
  const file = sessionRecordingFile(sessionId);
  if (file.exists) file.delete();
}

/** Read + parse a recording file; null when missing or corrupt. */
export async function readSessionRecording(sessionId: string): Promise<RecordedSession | null> {
  const file = sessionRecordingFile(sessionId);
  if (!file.exists) return null;
  try {
    return JSON.parse(await file.text()) as RecordedSession;
  } catch {
    return null;
  }
}

/**
 * Dev-menu listing: every recording file joined with its upload status,
 * plus file-less terminal records (uploaded files are deleted, so the map
 * is the only place their outcome survives).
 */
export async function listRecordingUploads(): Promise<RecordingUploadListEntry[]> {
  const metas = await readMap();
  const entries: RecordingUploadListEntry[] = [];
  const seen = new Set<string>();
  for (const file of listSessionRecordings()) {
    const sessionId = sessionIdFromRecordingFileName(file.name);
    seen.add(sessionId);
    const meta = metas[sessionId];
    const entry: RecordingUploadListEntry = {
      sessionId,
      status: meta?.status ?? 'pending',
      file,
    };
    if (meta?.error) entry.error = meta.error;
    entries.push(entry);
  }
  for (const [sessionId, meta] of Object.entries(metas)) {
    // File-less pending entries are just synced-session bookkeeping.
    if (!seen.has(sessionId) && meta.status !== 'pending') {
      const entry: RecordingUploadListEntry = {
        sessionId,
        status: meta.status,
        file: null,
      };
      if (meta.error) entry.error = meta.error;
      entries.push(entry);
    }
  }
  return entries;
}
