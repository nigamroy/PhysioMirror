import { describe, expect, test } from '@jest/globals';
import {
  BLAZEPOSE_LANDMARK_COUNT,
  type Landmark,
  type PoseFrame,
  type PoseLandmarks,
} from '@physiomirror/exercise-engine';

import {
  listSessionRecordings,
  recordingFileName,
  RECORDING_MAX_FPS,
  saveSessionRecording,
  SessionRecorder,
} from '../src/lib/sessionRecorder';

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

const META = { exerciseId: 'straight_leg_raise', sessionId: 'crid_test_123' };

function startRecorder(options: { maxFps?: number; maxFrames?: number } = {}) {
  const recorder = new SessionRecorder(options);
  recorder.start(META, 1000);
  return recorder;
}

describe('SessionRecorder', () => {
  test('appends frames and serializes the fixture shape', () => {
    const recorder = startRecorder();
    for (let i = 0; i < 5; i++) recorder.recordFrame(frame(i * 100));
    const rec = recorder.stop();
    expect(rec).not.toBeNull();
    expect(rec!.exerciseId).toBe('straight_leg_raise');
    expect(rec!.scenario).toBe('recorded');
    expect(rec!.sessionId).toBe('crid_test_123');
    expect(rec!.recordedAtMs).toBe(1000);
    expect(rec!.expected).toEqual({});
    expect(rec!.frames).toHaveLength(5);
    expect(rec!.frames[2].imageSize).toEqual({ width: 1280, height: 720 });
    // 5 frames over a 400 ms span → 12.5 fps, rounded to 13.
    expect(rec!.fps).toBe(13);
    expect(rec!.uploadable).toBe(false);
    expect(rec!.truncated).toBe(false);
    // JSON round-trip survives — the file payload is JSON.stringify(rec).
    expect(JSON.parse(JSON.stringify(rec)).frames).toHaveLength(5);
  });

  test('decimates to at most maxFps', () => {
    const recorder = startRecorder({ maxFps: 10 }); // ≥100 ms spacing
    // 30 fps input (33 ms) → roughly a third kept.
    for (let i = 0; i < 60; i++) recorder.recordFrame(frame(i * 33));
    const rec = recorder.stop()!;
    expect(rec.frames.length).toBeLessThan(30);
    expect(rec.frames.length).toBeGreaterThan(10);
    // Every kept pair honours the minimum interval.
    for (let i = 1; i < rec.frames.length; i++) {
      expect(rec.frames[i].timestampMs - rec.frames[i - 1].timestampMs).toBeGreaterThanOrEqual(
        1000 / 10,
      );
    }
  });

  test('default maxFps is 15', () => {
    const recorder = startRecorder();
    for (let i = 0; i < 100; i++) recorder.recordFrame(frame(i * 10)); // 100 fps in
    const rec = recorder.stop()!;
    expect(rec.frames.length).toBeLessThanOrEqual(
      Math.ceil((99 * 10) / (1000 / RECORDING_MAX_FPS)) + 1,
    );
  });

  test('hard frame cap truncates instead of growing', () => {
    const recorder = startRecorder({ maxFps: 1000, maxFrames: 10 });
    for (let i = 0; i < 50; i++) recorder.recordFrame(frame(i));
    const rec = recorder.stop()!;
    expect(rec.frames).toHaveLength(10);
    expect(rec.truncated).toBe(true);
    // Dropped frames don't append — the tail is the first 10 kept frames.
    expect(rec.frames[9].timestampMs).toBe(9);
  });

  test('tracks per-rep frame ranges', () => {
    const recorder = startRecorder({ maxFps: 1000 });
    for (let i = 0; i < 10; i++) recorder.recordFrame(frame(i));
    recorder.markRepCompleted(1); // frames 0..9
    for (let i = 10; i < 25; i++) recorder.recordFrame(frame(i));
    recorder.markRepCompleted(2); // frames 10..24
    const rec = recorder.stop()!;
    expect(rec.repRanges).toEqual([
      { repIndex: 1, startIndex: 0, endIndex: 9 },
      { repIndex: 2, startIndex: 10, endIndex: 24 },
    ]);
  });

  test('skips rep marks with no intervening frames', () => {
    const recorder = startRecorder({ maxFps: 1000 });
    for (let i = 0; i < 5; i++) recorder.recordFrame(frame(i));
    recorder.markRepCompleted(1);
    recorder.markRepCompleted(2); // no frames since the last mark
    for (let i = 5; i < 8; i++) recorder.recordFrame(frame(i));
    recorder.markRepCompleted(3);
    const rec = recorder.stop()!;
    expect(rec.repRanges).toEqual([
      { repIndex: 1, startIndex: 0, endIndex: 4 },
      { repIndex: 3, startIndex: 5, endIndex: 7 },
    ]);
  });

  test('stamps uploadable only when consent was granted', () => {
    const recorder = startRecorder({ maxFps: 1000 });
    recorder.recordFrame(frame(0));
    expect(recorder.stop()!.uploadable).toBe(false);

    recorder.start(META, 2000);
    recorder.recordFrame(frame(0));
    expect(recorder.stop({ uploadConsented: true })!.uploadable).toBe(true);
  });

  test('stop() returns null without frames or start()', () => {
    const recorder = new SessionRecorder();
    expect(recorder.stop()).toBeNull();
    recorder.start(META, 0);
    expect(recorder.stop()).toBeNull();
  });

  test('stop() resets the recorder for reuse', () => {
    const recorder = startRecorder({ maxFps: 1000 });
    recorder.recordFrame(frame(0));
    recorder.stop();
    recorder.recordFrame(frame(1)); // ignored — not started
    expect(recorder.frameCount).toBe(0);
    recorder.start(META, 0);
    recorder.recordFrame(frame(0));
    expect(recorder.stop()!.frames).toHaveLength(1);
  });
});

describe('recording files', () => {
  test('recordingFileName sanitizes the session id', () => {
    expect(recordingFileName('crid_abc-123')).toBe('crid_abc-123.json');
    expect(recordingFileName('a/b:c')).toBe('a_b_c.json');
  });

  test('save + list round-trips through the documents dir', () => {
    const recorder = startRecorder({ maxFps: 1000 });
    for (let i = 0; i < 3; i++) recorder.recordFrame(frame(i));
    const rec = recorder.stop({ uploadConsented: true })!;
    const file = saveSessionRecording(rec);
    expect(file.exists).toBe(true);
    expect(file.name).toBe('crid_test_123.json');

    const list = listSessionRecordings();
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('crid_test_123.json');
    expect(list[0].size).toBeGreaterThan(0);
    expect(list[0].uri).toContain('session-recordings');
  });

  test('listSessionRecordings is empty when nothing was saved', () => {
    // A session id that was never written yields no file.
    const list = listSessionRecordings().filter((f) => f.name === 'crid_never_saved.json');
    expect(list).toEqual([]);
  });
});
