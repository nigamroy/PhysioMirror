/**
 * Adaptive low-pass smoothing for noisy pose landmarks.
 *
 * {@link OneEuroFilter} is the standard 1€ filter (Casiez et al., CHI 2012):
 * a low-pass filter whose cutoff frequency adapts to the signal's speed —
 * heavy smoothing while the joint is still (kills jitter), light smoothing
 * while it moves fast (kills lag).
 */

import type { Landmark, PoseFrame, PoseLandmarks, SmoothingParams } from './types.js';

const TWO_PI = 2 * Math.PI;
/** Floor for the time delta between samples, in seconds. */
const MIN_DT_SECONDS = 1e-6;

/** alpha for a first-order low-pass filter with the given cutoff and sample period. */
function smoothingAlpha(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (TWO_PI * cutoffHz);
  return 1 / (1 + tau / dtSeconds);
}

/** Plain first-order exponential low-pass filter. */
class LowPassFilter {
  private prev: number | null = null;

  /** y' = alpha * x + (1 - alpha) * y_prev ; first sample passes through. */
  filter(x: number, alpha: number): number {
    const y = this.prev === null ? x : alpha * x + (1 - alpha) * this.prev;
    this.prev = y;
    return y;
  }

  reset(): void {
    this.prev = null;
  }
}

/**
 * 1€ filter for a single scalar stream.
 *
 * @param minCutoff Minimum cutoff frequency in Hz (jitter suppression).
 * @param beta      Speed coefficient — how much the cutoff rises per unit of
 *                  filtered derivative (lag suppression during fast motion).
 * @param dCutoff   Cutoff in Hz used to smooth the derivative estimate.
 */
export class OneEuroFilter {
  readonly minCutoff: number;
  readonly beta: number;
  readonly dCutoff: number;

  private readonly xFilter = new LowPassFilter();
  private readonly dxFilter = new LowPassFilter();
  private tPrev: number | null = null;
  private xPrev: number | null = null;

  constructor(minCutoff = 1.0, beta = 0.0, dCutoff = 1.0) {
    if (!(minCutoff > 0) || !(dCutoff > 0) || beta < 0) {
      throw new RangeError('OneEuroFilter requires minCutoff > 0, dCutoff > 0, beta >= 0');
    }
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  /**
   * Push one sample; returns the smoothed value.
   * `timestampMs` must be non-decreasing across calls.
   */
  filter(value: number, timestampMs: number): number {
    const t = timestampMs / 1000;

    if (this.tPrev === null || this.xPrev === null) {
      // First sample: nothing to smooth against — pass through.
      this.tPrev = t;
      this.xPrev = value;
      return this.xFilter.filter(value, 1);
    }

    const dt = Math.max(t - this.tPrev, MIN_DT_SECONDS);

    // Smoothed estimate of the signal's speed.
    const rawDerivative = (value - this.xPrev) / dt;
    const edx = this.dxFilter.filter(rawDerivative, smoothingAlpha(this.dCutoff, dt));

    // Faster signal → higher cutoff → less smoothing (less lag).
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const result = this.xFilter.filter(value, smoothingAlpha(cutoff, dt));

    this.tPrev = t;
    this.xPrev = value;
    return result;
  }

  /** Forget all history; the next sample passes through unsmoothed. */
  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.tPrev = null;
    this.xPrev = null;
  }
}

/**
 * Tunables shared by every per-landmark, per-coordinate filter. Alias of
 * {@link SmoothingParams} — the same shape an {@link ExerciseDefinition}
 * carries in its `smoothing` field.
 */
export type LandmarkSmootherOptions = SmoothingParams;

type Coord = 'x' | 'y' | 'z' | 'visibility';

/**
 * Applies one {@link OneEuroFilter} per coordinate (x, y, z, visibility) per
 * landmark, so a whole {@link PoseFrame} can be smoothed in one call.
 *
 * Skeleton status: functional — created filters are lazily instantiated on
 * first use. Phase 1 may add per-landmark tuning and gap handling.
 */
export class LandmarkSmoother {
  private readonly filters = new Map<string, OneEuroFilter>();

  constructor(private readonly options: LandmarkSmootherOptions = {}) {}

  private filterFor(index: number, coord: Coord): OneEuroFilter {
    const key = `${index}:${coord}`;
    let filter = this.filters.get(key);
    if (filter === undefined) {
      filter = new OneEuroFilter(this.options.minCutoff, this.options.beta, this.options.dCutoff);
      this.filters.set(key, filter);
    }
    return filter;
  }

  /**
   * Return a new frame with every landmark coordinate smoothed. Generic over
   * the frame type so a {@link CorrectedFrame} stays corrected — smoothing
   * preserves the coordinate space it is given.
   */
  smooth<T extends PoseFrame>(frame: T): T {
    const landmarks = frame.landmarks.map((lm, i) => {
      const smoothed: Landmark = {
        x: this.filterFor(i, 'x').filter(lm.x, frame.timestampMs),
        y: this.filterFor(i, 'y').filter(lm.y, frame.timestampMs),
        z: this.filterFor(i, 'z').filter(lm.z, frame.timestampMs),
        visibility: this.filterFor(i, 'visibility').filter(lm.visibility, frame.timestampMs),
      };
      return smoothed;
    }) as PoseLandmarks;
    // The smoothed landmarks keep the input's coordinate space, so the
    // frame type is preserved (e.g. CorrectedFrame stays corrected).
    return { ...frame, landmarks } as T;
  }

  /** Drop all filter state (e.g. when the camera view changes). */
  reset(): void {
    this.filters.clear();
  }
}
