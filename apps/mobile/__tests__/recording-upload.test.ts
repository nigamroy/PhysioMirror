import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import {
  BLAZEPOSE_LANDMARK_COUNT,
  type Landmark,
  type PoseFrame,
  type PoseLandmarks,
} from '@physiomirror/exercise-engine';

import { ApiError } from '../src/lib/client';
import * as client from '../src/lib/client';
import {
  enqueueSessionRecordingIfReady,
  MemoryOutboxStore,
  purgeQueuedSessionRecordings,
  sendSessionRecording,
  sweepSessionRecordings,
  SyncEngine,
} from '../src/lib/outbox';
import {
  getRecordingUpload,
  listRecordingUploads,
  markRecordingSaved,
  noteSessionSynced,
} from '../src/lib/recordingUpload';
import {
  saveSessionRecording,
  sessionRecordingFile,
  type RecordedSession,
} from '../src/lib/sessionRecorder';
import { CONSENT_RECORDING_UPLOAD } from '../src/lib/storage';

// --- helpers ---------------------------------------------------------------

function frame(timestampMs: number): PoseFrame {
  const landmarks: Landmark[] = Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) => ({
    x: 0.5,
    y: i / 100,
    z: 0,
    visibility: 0.99,
  }));
  return {
    landmarks: landmarks as PoseLandmarks,
    timestampMs,
    imageSize: { width: 1280, height: 720 },
  };
}

function makeRecording(sessionId: string, uploadable = true): RecordedSession {
  return {
    exerciseId: 'straight_leg_raise',
    scenario: 'recorded',
    fps: 10,
    expected: {},
    sessionId,
    recordedAtMs: 1000,
    uploadable,
    truncated: false,
    repRanges: [],
    frames: [frame(0), frame(100)],
  };
}

async function grantConsent(granted = true): Promise<void> {
  await AsyncStorage.setItem(CONSENT_RECORDING_UPLOAD, granted ? 'yes' : 'no');
}

/** Flush the fire-and-forget sync pass kicked off by enqueue(). */
async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Engine wired like getSyncEngine(): the session sender records the
 * crid → server-id link and queues the recording, mirroring production.
 */
function makeEngine(options: { isOnline?: () => Promise<boolean> } = {}) {
  const store = new MemoryOutboxStore();
  let engine: SyncEngine;
  engine = new SyncEngine({
    store,
    senders: {
      session: async (payload) => {
        const session = await client.createSession(payload as never);
        const crid = (payload as { client_request_id?: unknown }).client_request_id;
        if (typeof crid === 'string') {
          await noteSessionSynced(crid, session.id);
          await enqueueSessionRecordingIfReady(store, engine, crid);
        }
        return session;
      },
      pain: () => Promise.resolve({}),
      consent: () => Promise.resolve(),
      session_recording: sendSessionRecording,
      dosage_request: () => Promise.resolve({}),
    },
    isOnline: options.isOnline ?? (() => Promise.resolve(true)),
  });
  return { engine, store };
}

let uploadSpy: jest.SpiedFunction<typeof client.uploadSessionRecording>;

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  await AsyncStorage.clear();
  uploadSpy = jest
    .spyOn(client, 'uploadSessionRecording')
    .mockResolvedValue({ id: 'rec-1' } as never);
  // Session POST always resolves a server id — override per test as needed.
  jest.spyOn(client, 'createSession').mockResolvedValue({ id: 'srv-session-1' } as never);
});

// Unique ids per test keep the shared in-memory FS state isolated.
let n = 0;
function crid(): string {
  n += 1;
  return `crid_test_${n}`;
}

describe('recording upload — consent gate', () => {
  test('no enqueue and no POST while consent is off', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id));
    await markRecordingSaved(id, true);
    await noteSessionSynced(id, 'srv-1');
    const { engine, store } = makeEngine();

    expect(await enqueueSessionRecordingIfReady(store, engine, id)).toBe(false);
    expect(await store.count()).toBe(0);
    expect(uploadSpy).not.toHaveBeenCalled();
  });

  test('a queued row is deferred (not sent, no attempt burned) when consent is off', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id));
    await markRecordingSaved(id, true);
    await noteSessionSynced(id, 'srv-2');
    // Consent never granted → the sender must defer, keeping the row queued
    // without consuming a retry attempt.
    await grantConsent(false);
    const { engine, store } = makeEngine();
    await engine.enqueue('session_recording', {
      client_request_id: id,
      session_server_id: 'srv-2',
    });
    await flush();

    expect(uploadSpy).not.toHaveBeenCalled();
    const [row] = await store.list();
    expect(row.attempts).toBe(0);
    expect(sessionRecordingFile(id).exists).toBe(true);
    expect((await getRecordingUpload(id))?.status).toBe('pending');
  });

  test('a file stamped uploadable:false never uploads even with consent', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id, false));
    await markRecordingSaved(id, false);
    await noteSessionSynced(id, 'srv-3');
    await grantConsent(true);
    const { engine, store } = makeEngine();

    // markRecordingSaved marks it failed up front → sweep skips it.
    expect(await sweepSessionRecordings(engine, store)).toBe(0);
    expect((await getRecordingUpload(id))?.status).toBe('failed');

    // And a stray row is still dropped without a POST.
    await engine.enqueue('session_recording', {
      client_request_id: id,
      session_server_id: 'srv-3',
    });
    await flush();
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(await store.count()).toBe(0);
    expect(sessionRecordingFile(id).exists).toBe(true); // kept for local replay
  });
});

describe('recording upload — triggers', () => {
  test('session sync queues + uploads the recording (enqueue-on-sync)', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id));
    await markRecordingSaved(id, true);
    await grantConsent(true);
    const { engine, store } = makeEngine();

    const synced = (await engine.enqueueAndSync('session', {
      client_request_id: id,
      plan_item_id: 'plan-1',
    })) as { id: string };
    expect(synced.id).toBe('srv-session-1');

    // The recording row was enqueued inside the session sender; the chained
    // follow-up pass uploads it.
    await flush();
    await engine.sync({ force: true });

    expect(uploadSpy).toHaveBeenCalledWith(
      'srv-session-1',
      expect.objectContaining({ sessionId: id, exerciseId: 'straight_leg_raise' }),
    );
    expect(await store.count()).toBe(0);
    expect(sessionRecordingFile(id).exists).toBe(false); // file cleaned up
    expect((await getRecordingUpload(id))?.status).toBe('uploaded');
  });

  test('sweep picks up a recording whose session synced in a previous run', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id));
    // Simulate the pre-restart state: file + status + server id exist, but
    // the outbox row was never written (app killed mid-enqueue).
    await markRecordingSaved(id, true);
    await noteSessionSynced(id, 'srv-restart');
    await grantConsent(true);

    const { engine, store } = makeEngine(); // fresh engine + empty outbox
    expect(await sweepSessionRecordings(engine, store)).toBe(1);
    await engine.sync({ force: true });

    expect(uploadSpy).toHaveBeenCalledWith('srv-restart', expect.objectContaining({}));
    expect(sessionRecordingFile(id).exists).toBe(false);
    expect((await getRecordingUpload(id))?.status).toBe('uploaded');
  });

  test('sweep skips recordings whose session has not synced yet', async () => {
    const id = crid();
    saveSessionRecording(makeRecording(id));
    await markRecordingSaved(id, true); // no noteSessionSynced
    await grantConsent(true);
    const { engine, store } = makeEngine();

    expect(await sweepSessionRecordings(engine, store)).toBe(0);
    expect(await store.count()).toBe(0);
  });
});

describe('recording upload — server responses', () => {
  async function enqueueReady(id: string, serverId: string) {
    saveSessionRecording(makeRecording(id));
    await markRecordingSaved(id, true);
    await noteSessionSynced(id, serverId);
    await grantConsent(true);
    const { engine, store } = makeEngine();
    await engine.enqueue('session_recording', {
      client_request_id: id,
      session_server_id: serverId,
    });
    await flush();
    return { engine, store };
  }

  test('409 conflict counts as uploaded and deletes the file', async () => {
    const id = crid();
    uploadSpy.mockRejectedValue(new ApiError(409, 'Recording already exists'));
    const { store } = await enqueueReady(id, 'srv-409');

    expect(await store.count()).toBe(0);
    expect(sessionRecordingFile(id).exists).toBe(false);
    expect((await getRecordingUpload(id))?.status).toBe('uploaded');
  });

  test.each([413, 422])('%i drops the row and marks failed permanently', async (status) => {
    const id = crid();
    uploadSpy.mockRejectedValue(new ApiError(status, 'nope'));
    const { store } = await enqueueReady(id, `srv-${status}`);

    expect(await store.count()).toBe(0); // row dropped — no retry
    expect(sessionRecordingFile(id).exists).toBe(true); // file kept for dev
    const meta = await getRecordingUpload(id);
    expect(meta?.status).toBe('failed');
    expect(meta?.error).toBe(`http_${status}`);
  });

  test('403 defers the row without burning attempts (consent may lag)', async () => {
    const id = crid();
    uploadSpy.mockRejectedValue(new ApiError(403, 'Recording upload consent not granted'));
    const { store } = await enqueueReady(id, 'srv-403');

    const [row] = await store.list();
    expect(row.attempts).toBe(0); // deferred, not failed
    expect(sessionRecordingFile(id).exists).toBe(true);
    expect((await getRecordingUpload(id))?.status).toBe('pending');
  });

  test('a missing file drops the row and marks failed', async () => {
    const id = crid(); // no file written
    await markRecordingSaved(id, true);
    await grantConsent(true);
    const { engine, store } = makeEngine();
    await engine.enqueue('session_recording', {
      client_request_id: id,
      session_server_id: 'srv-missing',
    });
    await flush();

    expect(uploadSpy).not.toHaveBeenCalled();
    expect(await store.count()).toBe(0);
    expect((await getRecordingUpload(id))?.status).toBe('failed');
  });

  test('transient errors keep the row for retry', async () => {
    const id = crid();
    uploadSpy.mockRejectedValue(new ApiError(0, 'Network request failed'));
    const { store } = await enqueueReady(id, 'srv-offline');

    const [row] = await store.list();
    expect(row.attempts).toBe(1);
    expect((await getRecordingUpload(id))?.status).toBe('pending');
    expect(sessionRecordingFile(id).exists).toBe(true);
  });
});

describe('recording upload — bookkeeping', () => {
  test('listRecordingUploads merges files and terminal map entries', async () => {
    const pendingId = crid();
    const uploadedId = crid();
    saveSessionRecording(makeRecording(pendingId));
    await markRecordingSaved(pendingId, true);
    saveSessionRecording(makeRecording(uploadedId));
    await markRecordingSaved(uploadedId, true);
    await noteSessionSynced(uploadedId, 'srv-x');
    await grantConsent(true);
    const { engine } = makeEngine();

    // Upload the second one → its file is deleted but the record stays.
    await engine.enqueue('session_recording', {
      client_request_id: uploadedId,
      session_server_id: 'srv-x',
    });
    await flush();

    const list = await listRecordingUploads();
    const pending = list.find((e) => e.sessionId === pendingId);
    const uploaded = list.find((e) => e.sessionId === uploadedId);
    expect(pending?.status).toBe('pending');
    expect(pending?.file?.name).toBe(`${pendingId}.json`);
    expect(uploaded?.status).toBe('uploaded');
    expect(uploaded?.file).toBeNull();
  });

  test('purgeQueuedSessionRecordings removes only recording rows', async () => {
    const id = crid();
    await grantConsent(false); // keep the send deferred so rows stay queued
    const { engine, store } = makeEngine({ isOnline: () => Promise.resolve(false) });
    await engine.enqueue('session_recording', {
      client_request_id: id,
      session_server_id: 'srv-purge',
    });
    await engine.enqueue('pain', { timing: 'before', score: 1 });
    await flush();

    expect(await store.count()).toBe(2);
    expect(await purgeQueuedSessionRecordings(store)).toBe(1);
    const rows = await store.list();
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('pain');
  });

  test('noteSessionSynced preserves an existing failed status', async () => {
    const id = crid();
    await markRecordingSaved(id, false); // → failed / not_uploadable
    await noteSessionSynced(id, 'srv-late');
    const meta = await getRecordingUpload(id);
    expect(meta?.status).toBe('failed');
    expect(meta?.sessionServerId).toBe('srv-late');
  });
});
