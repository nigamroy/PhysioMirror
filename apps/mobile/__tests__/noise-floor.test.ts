import { describe, expect, test } from '@jest/globals';
import {
  BLAZEPOSE,
  BLAZEPOSE_LANDMARK_COUNT,
  EXERCISE_DEFINITIONS,
  type Landmark,
  type PoseFrame,
  type PoseLandmarks,
} from '@physiomirror/exercise-engine';

import {
  analyzeNoiseFloor,
  LANDMARK_NAMES,
  SUBTLE_EXERCISE_GATES,
  torsoLength,
} from '../src/lib/noiseFloor';

/** Fixed standing skeleton: shoulders at y=0.3, hips at y=0.5 → torso 0.2. */
const TORSO = 0.2;

function baseLandmarks(overrides: Partial<Record<number, Partial<Landmark>>> = {}): PoseLandmarks {
  const landmarks: Landmark[] = Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) => ({
    x: 0.5,
    y: 0.3 + i * 0.02,
    z: 0,
    visibility: 0.99,
  }));
  // Torso reference points (both sides symmetric → torso length 0.2).
  landmarks[BLAZEPOSE.LEFT_SHOULDER] = { x: 0.4, y: 0.3, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.LEFT_HIP] = { x: 0.4, y: 0.5, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.RIGHT_SHOULDER] = { x: 0.6, y: 0.3, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.RIGHT_HIP] = { x: 0.6, y: 0.5, z: 0, visibility: 0.99 };
  // Straight leg for the SLR joints: hip → knee → ankle collinear.
  landmarks[BLAZEPOSE.LEFT_KNEE] = { x: 0.4, y: 0.7, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.LEFT_ANKLE] = { x: 0.4, y: 0.9, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.LEFT_HEEL] = { x: 0.4, y: 0.92, z: 0, visibility: 0.99 };
  landmarks[BLAZEPOSE.RIGHT_HEEL] = { x: 0.6, y: 0.92, z: 0, visibility: 0.99 };
  for (const [index, patch] of Object.entries(overrides)) {
    landmarks[Number(index)] = { ...landmarks[Number(index)], ...patch };
  }
  return landmarks as PoseLandmarks;
}

function frame(timestampMs: number, overrides?: Parameters<typeof baseLandmarks>[0]): PoseFrame {
  return { landmarks: baseLandmarks(overrides), timestampMs };
}

/** `count` frames at 100 ms intervals starting at t=0. */
function sequence(count: number, overrides?: Parameters<typeof baseLandmarks>[0]): PoseFrame[] {
  return Array.from({ length: count }, (_, i) => frame(i * 100, overrides));
}

describe('torsoLength', () => {
  test('returns the mean shoulder→hip distance', () => {
    expect(torsoLength(frame(0))).toBeCloseTo(TORSO, 6);
  });

  test('falls back to one side when the other is not visible', () => {
    const f = frame(0, { [BLAZEPOSE.RIGHT_SHOULDER]: { visibility: 0 } });
    expect(torsoLength(f)).toBeCloseTo(TORSO, 6);
  });

  test('returns null when no torso side is visible', () => {
    const f = frame(0, {
      [BLAZEPOSE.LEFT_SHOULDER]: { visibility: 0 },
      [BLAZEPOSE.RIGHT_SHOULDER]: { visibility: 0 },
    });
    expect(torsoLength(f)).toBeNull();
  });
});

describe('analyzeNoiseFloor — landmark stats', () => {
  test('a stationary subject has zero positional jitter', () => {
    const report = analyzeNoiseFloor(sequence(30), { durationMs: 3000, startedAtMs: 0 });
    expect(report.frameCount).toBe(30);
    const heel = report.landmarks[BLAZEPOSE.LEFT_HEEL];
    expect(heel.name).toBe('LEFT_HEEL');
    expect(heel.meanVisibility).toBeCloseTo(0.99, 6);
    expect(heel.sampleCount).toBe(30);
    expect(heel.stddevTorso).toBeCloseTo(0, 6);
  });

  test('alternating x jitter reports the expected stddev in torso units', () => {
    // ±0.004 normalized x on the left heel → stddev 0.004 / 0.2 = 0.02 torso.
    const frames = Array.from({ length: 20 }, (_, i) =>
      frame(i * 100, { [BLAZEPOSE.LEFT_HEEL]: { x: 0.4 + (i % 2 === 0 ? 0.004 : -0.004) } }),
    );
    const report = analyzeNoiseFloor(frames, { durationMs: 2000, startedAtMs: 0 });
    const heel = report.landmarks[BLAZEPOSE.LEFT_HEEL];
    expect(heel.stddevXTorso).toBeCloseTo(0.02, 6);
    expect(heel.stddevTorso).toBeCloseTo(0.02, 6);
  });

  test('low-visibility landmarks are excluded from position samples', () => {
    const report = analyzeNoiseFloor(sequence(10, { [BLAZEPOSE.LEFT_HEEL]: { visibility: 0.1 } }), {
      durationMs: 1000,
      startedAtMs: 0,
    });
    const heel = report.landmarks[BLAZEPOSE.LEFT_HEEL];
    expect(heel.sampleCount).toBe(0);
    expect(heel.stddevTorso).toBeNull();
    expect(heel.meanVisibility).toBeCloseTo(0.1, 6);
  });

  test('frames without a visible torso contribute no position samples', () => {
    const frames = sequence(10, {
      [BLAZEPOSE.LEFT_SHOULDER]: { visibility: 0 },
      [BLAZEPOSE.RIGHT_SHOULDER]: { visibility: 0 },
    });
    const report = analyzeNoiseFloor(frames, { durationMs: 1000, startedAtMs: 0 });
    expect(report.landmarks[BLAZEPOSE.LEFT_HEEL].stddevTorso).toBeNull();
  });
});

describe('analyzeNoiseFloor — angle jitter', () => {
  test('covers the primary + secondary joints of every exercise', () => {
    const report = analyzeNoiseFloor(sequence(10), { durationMs: 1000, startedAtMs: 0 });
    const expected = EXERCISE_DEFINITIONS.reduce((n, d) => n + 1 + (d.secondaryAngle ? 1 : 0), 0);
    expect(report.joints.length).toBe(expected);
    const slr = report.joints.find(
      (j) => j.exerciseId === 'straight_leg_raise' && j.role === 'secondary',
    );
    expect(slr?.vertex).toBe(BLAZEPOSE.LEFT_KNEE);
  });

  test('static skeleton has zero angle jitter', () => {
    const report = analyzeNoiseFloor(sequence(10), { durationMs: 1000, startedAtMs: 0 });
    for (const j of report.joints) {
      expect(j.stddevDeg === null || Math.abs(j.stddevDeg) < 1e-9).toBe(true);
    }
  });

  test('oscillating ankle produces the expected knee-angle jitter', () => {
    // SLR secondary joint: hip(23) → knee(25) → ankle(27). Ankle at x=0.45
    // gives 165.96° vs the straight 180° → alternating stddev ≈ 7.018°.
    const frames = Array.from({ length: 20 }, (_, i) =>
      frame(i * 100, { [BLAZEPOSE.LEFT_ANKLE]: { x: i % 2 === 0 ? 0.4 : 0.45 } }),
    );
    const report = analyzeNoiseFloor(frames, { durationMs: 2000, startedAtMs: 0 });
    const knee = report.joints.find(
      (j) => j.exerciseId === 'straight_leg_raise' && j.role === 'secondary',
    );
    expect(knee).toBeDefined();
    expect(knee!.stddevDeg).toBeCloseTo(7.018, 2);
  });
});

describe('analyzeNoiseFloor — dropout', () => {
  test('continuous capture reports ~0% dropout', () => {
    const report = analyzeNoiseFloor(sequence(30), { durationMs: 2900, startedAtMs: 0 });
    expect(report.dropoutPct).toBe(0);
  });

  test('a mid-recording gap and trailing silence count as dropout', () => {
    // 10 frames @100ms (0–900), 2 s hole, 10 frames (2900–3800),
    // then silence to the end of a 4800 ms window.
    const frames = [
      ...sequence(10),
      ...sequence(10).map((f) => ({ ...f, timestampMs: f.timestampMs + 2900 })),
    ];
    const report = analyzeNoiseFloor(frames, { durationMs: 4800, startedAtMs: 0 });
    // Missing: (2000 − 100 median) mid gap + (4800 − 3800) trailing = 2900.
    expect(report.dropoutPct).toBeCloseTo((2900 / 4800) * 100, 1);
  });

  test('zero frames means 100% dropout and insufficient-data verdicts', () => {
    const report = analyzeNoiseFloor([], { durationMs: 60_000, startedAtMs: 0 });
    expect(report.frameCount).toBe(0);
    expect(report.dropoutPct).toBe(100);
    for (const v of report.verdicts) {
      expect(v.verdict).toBe('insufficient_data');
      expect(v.jitterTorso).toBeNull();
    }
  });
});

describe('analyzeNoiseFloor — subtle-exercise verdicts', () => {
  test('calm heels → viable', () => {
    // ±0.004 x jitter → 0.02 torso < 0.03 threshold.
    const frames = Array.from({ length: 20 }, (_, i) =>
      frame(i * 100, { [BLAZEPOSE.LEFT_HEEL]: { x: 0.4 + (i % 2 === 0 ? 0.004 : -0.004) } }),
    );
    const report = analyzeNoiseFloor(frames, { durationMs: 2000, startedAtMs: 0 });
    for (const v of report.verdicts) {
      expect(v.verdict).toBe('viable');
      expect(v.jitterTorso).toBeCloseTo(0.02, 6);
    }
  });

  test('noisy heels → guided_only', () => {
    // ±0.008 x jitter → 0.04 torso > 0.03 threshold.
    const frames = Array.from({ length: 20 }, (_, i) =>
      frame(i * 100, { [BLAZEPOSE.LEFT_HEEL]: { x: 0.4 + (i % 2 === 0 ? 0.008 : -0.008) } }),
    );
    const report = analyzeNoiseFloor(frames, { durationMs: 2000, startedAtMs: 0 });
    for (const v of report.verdicts) {
      expect(v.verdict).toBe('guided_only');
    }
  });

  test('gates cover the heel landmarks of both subtle exercises', () => {
    for (const gate of SUBTLE_EXERCISE_GATES) {
      expect(gate.landmarkIndices).toContain(BLAZEPOSE.LEFT_HEEL);
      expect(gate.landmarkIndices).toContain(BLAZEPOSE.RIGHT_HEEL);
    }
  });
});

test('LANDMARK_NAMES covers all 33 BlazePose indices', () => {
  expect(LANDMARK_NAMES.length).toBe(BLAZEPOSE_LANDMARK_COUNT);
  expect(LANDMARK_NAMES[BLAZEPOSE.NOSE]).toBe('NOSE');
  expect(LANDMARK_NAMES[BLAZEPOSE.RIGHT_FOOT_INDEX]).toBe('RIGHT_FOOT_INDEX');
});
