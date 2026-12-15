import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import type { PoseFrame, PoseLandmarks } from '@physiomirror/exercise-engine';

import type { LandmarkFixture } from '../src/pose/fixtureTypes';
import { ReplaySource } from '../src/pose/ReplaySource';

/** Build a minimal fixture with `n` frames spaced `gapMs` apart. */
function makeFixture(timestamps: number[], scenario = 'correct_reps'): LandmarkFixture {
  const frames: PoseFrame[] = timestamps.map((timestampMs) => ({
    timestampMs,
    landmarks: Array.from({ length: 33 }, () => ({
      x: 0.5,
      y: 0.5,
      z: 0,
      visibility: 0.99,
    })) as PoseLandmarks,
  }));
  return {
    exerciseId: 'heel_slide',
    scenario,
    fps: 30,
    expected: {},
    frames,
  };
}

describe('ReplaySource', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('delivers frames at the recorded pace', async () => {
    const source = new ReplaySource(makeFixture([0, 100, 200, 300]));
    const received: number[] = [];
    source.onFrame((f) => received.push(f.timestampMs));

    await source.start();
    expect(received).toEqual([0]);

    jest.advanceTimersByTime(100);
    expect(received).toEqual([0, 100]);

    jest.advanceTimersByTime(100);
    expect(received).toEqual([0, 100, 200]);

    jest.advanceTimersByTime(100);
    expect(received).toEqual([0, 100, 200, 300]);
  });

  test('speed multiplier compresses the recorded gaps', async () => {
    const source = new ReplaySource(makeFixture([0, 100, 300]), { speed: 2 });
    const received: number[] = [];
    source.onFrame((f) => received.push(f.timestampMs));

    await source.start();
    jest.advanceTimersByTime(50); // 100ms gap at 2x → 50ms
    expect(received).toEqual([0, 100]);

    jest.advanceTimersByTime(100); // 200ms gap at 2x → 100ms
    expect(received).toEqual([0, 100, 300]);
  });

  test("speed 'asap' delivers every frame synchronously on start", async () => {
    const source = new ReplaySource(makeFixture([0, 33, 66, 99, 132]), {
      speed: 'asap',
    });
    const received: number[] = [];
    source.onFrame((f) => received.push(f.timestampMs));

    await source.start();
    expect(received).toEqual([0, 33, 66, 99, 132]);
  });

  test('unsubscribe stops delivery to that listener', async () => {
    const source = new ReplaySource(makeFixture([0, 100, 200]));
    const a: number[] = [];
    const b: number[] = [];
    const offA = source.onFrame((f) => a.push(f.timestampMs));
    source.onFrame((f) => b.push(f.timestampMs));

    await source.start();
    offA();
    jest.advanceTimersByTime(300);
    expect(a).toEqual([0]);
    expect(b).toEqual([0, 100, 200]);
  });

  test('stop() halts playback and resolves done', async () => {
    const source = new ReplaySource(makeFixture([0, 100, 200]));
    const received: number[] = [];
    source.onFrame((f) => received.push(f.timestampMs));
    const done = source.done;

    await source.start();
    jest.advanceTimersByTime(100);
    await source.stop();
    jest.advanceTimersByTime(1000);
    expect(received).toEqual([0, 100]);
    await expect(done).resolves.toBeUndefined();
  });

  test('loop restarts from the first frame', async () => {
    const source = new ReplaySource(makeFixture([0, 100]), { loop: true });
    const received: number[] = [];
    source.onFrame((f) => received.push(f.timestampMs));

    await source.start();
    jest.advanceTimersByTime(100); // end of first pass
    jest.advanceTimersByTime(100); // second pass begins
    expect(received).toEqual([0, 100, 0]);
    await source.stop();
  });

  test('onEnd fires once when playback finishes', async () => {
    const onEnd = jest.fn();
    const source = new ReplaySource(makeFixture([0, 100]), { onEnd });
    await source.start();
    jest.advanceTimersByTime(100);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
});
