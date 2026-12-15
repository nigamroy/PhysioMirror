import { beforeEach, describe, expect, jest, test } from '@jest/globals';

import { ApiError } from '../src/lib/client';
import {
  MemoryOutboxStore,
  SqliteOutboxStore,
  SyncEngine,
  type OutboxKind,
} from '../src/lib/outbox';
import { getFakeDb, resetFakeDb } from '../testing/fakeDb';
import { __resetDbForTests } from '../src/lib/db';

/** Flush the fire-and-forget sync pass kicked off by enqueue(). */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function makeEngine(
  senders: Partial<Record<OutboxKind, (payload: unknown) => Promise<unknown>>> = {},
  options: { isOnline?: () => Promise<boolean> } = {},
) {
  const store = new MemoryOutboxStore();
  const calls: { kind: OutboxKind; payload: Record<string, unknown> }[] = [];
  const wrapped = (kind: OutboxKind) => async (payload: unknown) => {
    calls.push({ kind, payload: payload as Record<string, unknown> });
    const sender = senders[kind];
    return sender ? sender(payload) : { ok: true };
  };
  const engine = new SyncEngine({
    store,
    senders: {
      session: wrapped('session'),
      pain: wrapped('pain'),
      consent: wrapped('consent'),
      session_recording: wrapped('session_recording'),
      dosage_request: wrapped('dosage_request'),
    },
    isOnline: options.isOnline,
  });
  return { engine, store, calls };
}

beforeEach(() => {
  jest.restoreAllMocks();
  resetFakeDb();
  __resetDbForTests();
});

describe('SyncEngine (memory store)', () => {
  test('enqueue persists locally first, then a successful sync removes it', async () => {
    const { engine, store, calls } = makeEngine();

    await engine.enqueue('session', { plan_item_id: 'abc' });
    await flush();

    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('session');
    expect(calls[0].payload.plan_item_id).toBe('abc');
    // client_request_id is stamped on every payload for idempotency.
    expect(String(calls[0].payload.client_request_id)).toMatch(/^crid_/);
    expect(await store.count()).toBe(0);
  });

  test('a failed send keeps the record and counts the attempt', async () => {
    const { engine, store } = makeEngine({
      session: () => Promise.reject(new ApiError(500, 'server down')),
    });

    await engine.enqueue('session', { plan_item_id: 'abc' });
    await flush();

    expect(await store.count()).toBe(1);
    const [row] = await store.list();
    expect(row.attempts).toBe(1);
    expect(row.last_error).toBe('server down');
  });

  test('offline → nothing is attempted and no attempts are recorded', async () => {
    const { engine, store, calls } = makeEngine({}, { isOnline: () => Promise.resolve(false) });

    await engine.enqueue('pain', { timing: 'before', score: 4 });
    await flush();

    expect(calls).toHaveLength(0);
    const [row] = await store.list();
    expect(row.attempts).toBe(0);
    expect(await store.count()).toBe(1);
  });

  test('offline-then-online: queued records sync in FIFO order', async () => {
    let online = false;
    const { engine, calls } = makeEngine({}, { isOnline: () => Promise.resolve(online) });

    await engine.enqueue('pain', { timing: 'before', score: 2 });
    await engine.enqueue('session', { plan_item_id: 's1' });
    await engine.enqueue('pain', { timing: 'after', score: 5 });
    await flush();
    expect(calls).toHaveLength(0);

    online = true;
    await engine.sync({ force: true });

    expect(calls.map((c) => c.kind)).toEqual(['pain', 'session', 'pain']);
    expect(await engine.pendingCount()).toBe(0);
  });

  test('a network-level error aborts the pass without burning later attempts', async () => {
    const { engine, store, calls } = makeEngine({
      session: () => Promise.reject(new ApiError(0, 'Network request failed')),
    });

    await engine.enqueue('session', { plan_item_id: 's1' });
    await engine.enqueue('pain', { timing: 'adhoc', score: 3 });
    await flush();

    // First record attempted + failed; second never ran.
    expect(calls).toHaveLength(1);
    const rows = await store.list();
    expect(rows).toHaveLength(2);
    expect(rows[0].attempts).toBe(1);
    expect(rows[1].attempts).toBe(0);
  });

  test('dosage_request payloads carry patient_id + client_request_id', async () => {
    const { engine, calls } = makeEngine({
      dosage_request: () => Promise.resolve({ id: 'req-1', status: 'pending' }),
    });

    const result = await engine.enqueueAndSync('dosage_request', {
      patient_id: 'patient-1',
      plan_item_id: 'item-1',
      field_changes: { reps: 12 },
      note: 'wants more reps',
    });

    expect(result).toEqual({ id: 'req-1', status: 'pending' });
    expect(calls[0].kind).toBe('dosage_request');
    expect(calls[0].payload.patient_id).toBe('patient-1');
    expect(String(calls[0].payload.client_request_id)).toMatch(/^crid_/);
  });

  test('enqueueAndSync resolves the sender result, or null when queued', async () => {
    const { engine } = makeEngine({
      session: () => Promise.resolve({ id: 'server-session-id' }),
      pain: () => Promise.reject(new ApiError(0, 'offline')),
    });

    const synced = await engine.enqueueAndSync('session', { a: 1 });
    expect(synced).toEqual({ id: 'server-session-id' });

    const queued = await engine.enqueueAndSync('pain', { score: 1 });
    expect(queued).toBeNull();
    expect(await engine.pendingCount()).toBe(1);
  });

  test('records past the attempt cap are skipped (dead-lettered)', async () => {
    const { engine, store, calls } = makeEngine({
      session: () => Promise.reject(new ApiError(500, 'still bad')),
    });
    const id = await engine.enqueue('session', { plan_item_id: 'x' });
    await flush();

    for (let i = 0; i < 9; i++) {
      await engine.sync({ force: true });
    }
    const [row] = await store.list();
    expect(row.attempts).toBeGreaterThanOrEqual(8);
    const beforeCalls = calls.length;

    await engine.sync({ force: true });
    expect(calls.length).toBe(beforeCalls); // skipped — dead-lettered
    expect(await engine.pendingCount()).toBe(1); // still kept + counted

    // Manual retry resets the row.
    await engine.retryAll();
    expect(calls.length).toBeGreaterThan(beforeCalls);
    void id;
  });
});

describe('deferred enqueue (amendable rows)', () => {
  test('enqueueDeferred persists the row WITHOUT kicking a sync pass', async () => {
    const { engine, store, calls } = makeEngine();

    const id = await engine.enqueueDeferred('session', { plan_item_id: 'abc' });
    await flush();

    expect(id).toBeGreaterThan(0);
    expect(calls).toHaveLength(0); // no send attempted
    expect(await store.count()).toBe(1);
  });

  test('updateQueuedPayload merges the patch into the stored payload', async () => {
    const { engine, store } = makeEngine();
    const id = await engine.enqueueDeferred('session', {
      plan_item_id: 'abc',
      summary: { completedReps: 3 },
    });

    const patched = await engine.updateQueuedPayload(id, {
      summary: { completedReps: 3, perceived_difficulty: 'too_easy' },
    });
    expect(patched).toBe(true);

    const [row] = await store.list();
    const payload = JSON.parse(row.payload) as Record<string, unknown>;
    expect(payload.plan_item_id).toBe('abc');
    expect(String(payload.client_request_id)).toMatch(/^crid_/);
    expect((payload.summary as Record<string, unknown>).perceived_difficulty).toBe('too_easy');
  });

  test('updateQueuedPayload returns false once the row is gone', async () => {
    const { engine } = makeEngine();
    expect(await engine.updateQueuedPayload(999, { a: 1 })).toBe(false);
  });

  test('syncQueuedRow ships only that row and resolves the sender result', async () => {
    const { engine, calls } = makeEngine({
      session: () => Promise.resolve({ id: 'server-id' }),
    });
    const sessionId = await engine.enqueueDeferred('session', { plan_item_id: 's1' });
    await engine.enqueueDeferred('pain', { timing: 'after', score: 2 });
    await flush();
    expect(calls).toHaveLength(0); // still nothing sent

    const synced = await engine.syncQueuedRow(sessionId);
    expect(synced).toEqual({ id: 'server-id' });
    expect(calls).toHaveLength(1);
    expect(calls[0].kind).toBe('session');
    // The pain row stayed queued — onlyId scoping.
    expect(await engine.pendingCount()).toBe(1);
  });

  test('syncQueuedRow on a missing row resolves the syncedRemotely sentinel', async () => {
    const { engine } = makeEngine();
    expect(await engine.syncQueuedRow(4242)).toEqual({ syncedRemotely: true });
  });
});

describe('SqliteOutboxStore (fake db)', () => {
  test('insert/list/markAttempt/remove/count round-trip', async () => {
    const store = new SqliteOutboxStore();
    const id = await store.insert('pain', '{"score":4}', 1234);

    let rows = await store.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id,
      kind: 'pain',
      payload: '{"score":4}',
      created_at: 1234,
      attempts: 0,
    });
    expect(await store.count()).toBe(1);

    await store.markAttempt(id, 'boom');
    rows = await store.list();
    expect(rows[0].attempts).toBe(1);
    expect(rows[0].last_error).toBe('boom');

    // Deferred-enqueue support: rewrite the payload in place.
    await store.updatePayload(id, '{"score":5}');
    rows = await store.list();
    expect(rows[0].payload).toBe('{"score":5}');

    await store.remove(id);
    expect(await store.count()).toBe(0);
    expect(getFakeDb().__rows).toHaveLength(0);
  });
});
