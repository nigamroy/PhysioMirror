import { describe, expect, it } from 'vitest';
import { ExerciseSession, type SessionOptions } from '../src/session.js';
import { LandmarkSmoother, OneEuroFilter } from '../src/smoothing.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE, BLAZEPOSE_LANDMARK_COUNT } from '../src/types.js';
import type { ExerciseDefinition, SmoothingParams } from '../src/types.js';
import { EXT_DEF, framesOf } from './helpers.js';

const FRAME_MS = 1000 / 30; // 30 fps

function variance(values: number[]): number {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
}

describe('OneEuroFilter', () => {
  it('passes the first sample through unsmoothed', () => {
    const f = new OneEuroFilter(1.0, 0.5);
    expect(f.filter(42, 0)).toBe(42);
  });

  it('passes a constant signal through unchanged', () => {
    const f = new OneEuroFilter(1.0, 0.5);
    for (let i = 0; i < 60; i++) {
      expect(f.filter(0.5, i * FRAME_MS)).toBeCloseTo(0.5, 6);
    }
  });

  it('reduces jitter on an alternating noisy signal', () => {
    const f = new OneEuroFilter(1.0, 0.5);
    const inputs: number[] = [];
    const outputs: number[] = [];
    for (let i = 0; i < 120; i++) {
      const noisy = 10 + (i % 2 === 0 ? 2 : -2); // ±2 jitter around 10
      inputs.push(noisy);
      outputs.push(f.filter(noisy, i * FRAME_MS));
    }
    // Skip warmup so the comparison reflects steady-state smoothing.
    const tailInputs = inputs.slice(20);
    const tailOutputs = outputs.slice(20);
    expect(variance(tailOutputs)).toBeLessThan(variance(tailInputs));
    // Mean should still track the true signal.
    const meanOut = tailOutputs.reduce((s, v) => s + v, 0) / tailOutputs.length;
    expect(meanOut).toBeCloseTo(10, 0);
  });

  it('keeps up with fast motion when beta > 0', () => {
    const sluggish = new OneEuroFilter(0.5, 0);
    const adaptive = new OneEuroFilter(0.5, 5);
    let lastSluggish = 0;
    let lastAdaptive = 0;
    for (let i = 0; i < 30; i++) {
      const ramp = i * 0.05; // fast steady ramp
      lastSluggish = sluggish.filter(ramp, i * FRAME_MS);
      lastAdaptive = adaptive.filter(ramp, i * FRAME_MS);
    }
    // The adaptive filter should lag less behind the ramp's final value.
    expect(lastAdaptive).toBeGreaterThan(lastSluggish);
  });

  it('rejects invalid parameters', () => {
    expect(() => new OneEuroFilter(0)).toThrow(RangeError);
    expect(() => new OneEuroFilter(1, -1)).toThrow(RangeError);
  });

  it('reset() makes the next sample pass through again', () => {
    const f = new OneEuroFilter(1.0, 0.5);
    for (let i = 0; i < 30; i++) f.filter(10, i * FRAME_MS);
    f.reset();
    expect(f.filter(3, 2000)).toBe(3);
  });
});

describe('LandmarkSmoother', () => {
  it('returns a full 33-landmark frame and does not mutate the input', () => {
    const smoother = new LandmarkSmoother({ minCutoff: 1, beta: 0.5 });
    const frame = makePoseFrame(0);
    const out = smoother.smooth(frame);
    expect(out.landmarks).toHaveLength(BLAZEPOSE_LANDMARK_COUNT);
    expect(out).not.toBe(frame);
    expect(out.landmarks[0]).not.toBe(frame.landmarks[0]);
    // First frame passes through.
    expect(out.landmarks[0].x).toBeCloseTo(frame.landmarks[0].x);
  });

  it('damps jitter on a specific landmark coordinate', () => {
    const smoother = new LandmarkSmoother({ minCutoff: 1, beta: 0.5 });
    const xs: number[] = [];
    for (let i = 0; i < 60; i++) {
      const jitterX = 0.5 + (i % 2 === 0 ? 0.05 : -0.05);
      const frame = makePoseFrame(i * FRAME_MS, {
        [BLAZEPOSE.LEFT_KNEE]: makeLandmark(jitterX, 0.7, 0, 1),
      });
      xs.push(smoother.smooth(frame).landmarks[BLAZEPOSE.LEFT_KNEE].x);
    }
    expect(variance(xs.slice(10))).toBeLessThan(variance([0.55, 0.45]));
    const last = xs[xs.length - 1];
    expect(Math.abs(last - 0.5)).toBeLessThan(0.02);
  });

  it('reset() clears per-landmark state', () => {
    const smoother = new LandmarkSmoother();
    smoother.smooth(makePoseFrame(0));
    smoother.reset();
    const out = smoother.smooth(
      makePoseFrame(1000, { [BLAZEPOSE.NOSE]: makeLandmark(0.9, 0.1, 0, 0.8) }),
    );
    expect(out.landmarks[BLAZEPOSE.NOSE].x).toBeCloseTo(0.9);
  });
});

/**
 * P0-T4: the per-exercise One Euro config exists because a fixed EMA
 * cannot win both games — static holds need heavy smoothing (jitter)
 * while fast reps need light smoothing (lag). These fixtures assert the
 * trade numerically against a plain EMA baseline, then verify the
 * definition→session precedence wiring end to end.
 */
describe('per-exercise smoothing vs plain EMA', () => {
  /** Plain first-order EMA baseline for comparison. */
  class Ema {
    private prev: number | null = null;
    constructor(private readonly alpha: number) {}
    filter(x: number): number {
      this.prev = this.prev === null ? x : this.alpha * x + (1 - this.alpha) * this.prev;
      return this.prev;
    }
  }

  /** Deterministic pseudo-noise in ±`amp` (seeded LCG). */
  function noise(amp: number, seed = 42): () => number {
    let s = seed;
    return () => {
      s = (s * 48271) % 2147483647;
      return (s / 2147483647 - 0.5) * 2 * amp;
    };
  }

  function meanAbsStep(xs: number[]): number {
    let sum = 0;
    for (let i = 1; i < xs.length; i++) sum += Math.abs(xs[i] - xs[i - 1]);
    return sum / (xs.length - 1);
  }

  it('static hold: One Euro output is less jittery than a plain EMA', () => {
    const euro = new OneEuroFilter(1.0, 0.05);
    const ema = new Ema(0.4);
    const jitter = noise(1.5); // ±1.5° sensor noise, realistic for a hold
    const euroOut: number[] = [];
    const emaOut: number[] = [];
    for (let i = 0; i < 120; i++) {
      const input = 100 + jitter(); // held angle with sensor noise
      const t = i * FRAME_MS;
      euroOut.push(euro.filter(input, t));
      emaOut.push(ema.filter(input));
    }
    // Steady-state jitter = mean frame-to-frame step of the output.
    const euroJitter = meanAbsStep(euroOut.slice(20));
    const emaJitter = meanAbsStep(emaOut.slice(20));
    expect(euroJitter).toBeLessThan(emaJitter);
    // Numerically: the adaptive floor buys a >1.5× jitter margin.
    expect(euroJitter * 1.5).toBeLessThan(emaJitter);
  });

  it('fast rep: One Euro lags less than a plain EMA', () => {
    const euro = new OneEuroFilter(1.0, 0.05);
    const ema = new Ema(0.4);
    let euroLag = 0;
    let emaLag = 0;
    const n = 24; // ~0.8 s concentric phase
    for (let i = 0; i < n; i++) {
      const angle = 90 + (80 * i) / (n - 1); // 90°→170° ramp ≈ 100°/s
      const t = i * FRAME_MS;
      euroLag += Math.abs(euro.filter(angle, t) - angle);
      emaLag += Math.abs(ema.filter(angle) - angle);
    }
    expect(euroLag / n).toBeLessThan(emaLag / n);
  });
});

describe('per-exercise smoothing config (ExerciseSession wiring)', () => {
  // Alternating target angle = held rep with ±2° sensor jitter. How much
  // of that jitter reaches currentAngles.primaryDeg depends on minCutoff.
  const JITTERED = Array.from({ length: 90 }, (_, i) => 120 + (i % 2 === 0 ? 2 : -2));

  function jitterVariance(defSmoothing?: SmoothingParams, sessionOptions?: SessionOptions): number {
    const def: ExerciseDefinition = { ...EXT_DEF, smoothing: defSmoothing };
    const session = new ExerciseSession(def, { nowMs: () => 0, ...sessionOptions });
    const degs = framesOf(def, JITTERED)
      .map((f) => session.handleFrame(f).currentAngles.primaryDeg)
      .filter((v): v is number => v !== null)
      .slice(20); // skip warmup
    return variance(degs);
  }

  it('definition.smoothing tunes the session smoother', () => {
    const heavy = jitterVariance({ minCutoff: 0.5 });
    const light = jitterVariance({ minCutoff: 20 });
    // Light smoothing lets nearly all ±2° jitter through; heavy suppresses it.
    expect(light).toBeGreaterThan(heavy * 4);
  });

  it('session smootherOptions override definition values per key', () => {
    const light = jitterVariance({ minCutoff: 20 });
    // Same key overridden → behaves like the session value (light).
    const overridden = jitterVariance({ minCutoff: 0.5 }, { smootherOptions: { minCutoff: 20 } });
    expect(overridden).toBeCloseTo(light, 6);

    // Different key overridden → the definition's minCutoff still applies.
    const merged = jitterVariance({ minCutoff: 0.5 }, { smootherOptions: { dCutoff: 10 } });
    expect(merged).toBeLessThan(light);
    expect(merged).toBeGreaterThan(0);
  });

  it('an exercise without smoothing falls back to filter defaults', () => {
    const light = jitterVariance({ minCutoff: 20 });
    // No smoothing config at all — must still run and damp jitter.
    expect(jitterVariance(undefined)).toBeLessThan(light);
  });
});
