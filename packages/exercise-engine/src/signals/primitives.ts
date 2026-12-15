/**
 * Frame-local signal primitives: joint/segment angles and torso-normalized
 * distances. Every signal gates its inputs on {@link DEFAULT_VISIBILITY_THRESHOLD}
 * and reports `unavailable` instead of emitting NaN or a silent zero.
 *
 * All positions are read in aspect-corrected space — signals only accept
 * {@link CorrectedFrame}s, so raw (anisotropic) coordinates fail to compile.
 */

import { jointAngle as jointAngleDeg } from '../geometry/index.js';
import type { CorrectedFrame, CorrectedLandmark } from '../geometry/frame.js';
import { torsoLength } from '../geometry/torso.js';
import { DEFAULT_VISIBILITY_THRESHOLD } from '../visibility.js';
import type { Signal, SignalResult, SignalUnavailable } from './types.js';

const RAD_TO_DEG = 180 / Math.PI;

/** Landmark at `index` if it passes the visibility gate, else null. */
function visibleLandmark(frame: CorrectedFrame, index: number): CorrectedLandmark | null {
  const lm = frame.landmarks[index];
  return lm !== undefined && lm.visibility >= DEFAULT_VISIBILITY_THRESHOLD ? lm : null;
}

function gated(index: number): SignalUnavailable {
  return { unavailable: `landmark ${index} below visibility` };
}

function finite(value: number): SignalResult {
  return Number.isFinite(value) ? { value } : { unavailable: 'degenerate geometry' };
}

/** Torso length of the current frame, or an unavailable result. */
function torsoOrUnavailable(frame: CorrectedFrame): { torso: number } | SignalUnavailable {
  const torso = torsoLength(frame);
  return torso === null ? { unavailable: 'torso not visible' } : { torso };
}

/**
 * Interior joint angle at `vertex` between landmarks `a` and `b`, in
 * degrees [0, 180].
 */
export function jointAngle(a: number, vertex: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lv = visibleLandmark(frame, vertex);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lv === null) return gated(vertex);
    if (lb === null) return gated(b);
    return finite(jointAngleDeg(la, lv, lb));
  };
}

/**
 * Signed angle between segment a→b and the horizontal axis, in degrees,
 * range (−90, 90]. Positive = `b` sits lower than `a` (y grows downward).
 */
export function segmentToHorizontal(a: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lb === null) return gated(b);
    const dx = Math.abs(lb.x - la.x);
    const dy = lb.y - la.y;
    if (dx === 0 && dy === 0) return { unavailable: 'degenerate segment' };
    return finite(Math.atan2(dy, dx) * RAD_TO_DEG);
  };
}

/**
 * Signed angle between segment a→b and the vertical axis, in degrees,
 * range (−90, 90]. Positive = `b` sits to the right of `a`.
 */
export function segmentToVertical(a: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lb === null) return gated(b);
    const dx = lb.x - la.x;
    const dy = Math.abs(lb.y - la.y);
    if (dx === 0 && dy === 0) return { unavailable: 'degenerate segment' };
    return finite(Math.atan2(dx, dy) * RAD_TO_DEG);
  };
}

/** Euclidean distance a→b in torso lengths. */
export function normDistance(a: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lb === null) return gated(b);
    const t = torsoOrUnavailable(frame);
    if (!('torso' in t)) return t;
    return finite(Math.hypot(lb.x - la.x, lb.y - la.y) / t.torso);
  };
}

/** Signed horizontal offset a→b in torso lengths (positive = b right of a). */
export function normDeltaX(a: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lb === null) return gated(b);
    const t = torsoOrUnavailable(frame);
    if (!('torso' in t)) return t;
    return finite((lb.x - la.x) / t.torso);
  };
}

/** Signed vertical offset a→b in torso lengths (positive = b HIGHER than a). */
export function normDeltaY(a: number, b: number): Signal {
  return (frame) => {
    const la = visibleLandmark(frame, a);
    const lb = visibleLandmark(frame, b);
    if (la === null) return gated(a);
    if (lb === null) return gated(b);
    const t = torsoOrUnavailable(frame);
    if (!('torso' in t)) return t;
    // y grows downward in image coordinates — flip so "higher" is positive.
    return finite((la.y - lb.y) / t.torso);
  };
}

/**
 * Postural sway: the population std-dev of `index`'s 2D position
 * (√(var x + var y), in torso lengths) across the trailing `windowMs`,
 * computed over the in-window history frames plus the current frame.
 * Needs ≥2 frames where the landmark is visible.
 */
export function sway(index: number, windowMs: number): Signal {
  return (frame, history) => {
    const t = torsoOrUnavailable(frame);
    if (!('torso' in t)) return t;
    const cur = visibleLandmark(frame, index);
    if (cur === null) return gated(index);

    const cutoff = frame.timestampMs - windowMs;
    let n = 0;
    let sumX = 0;
    let sumY = 0;
    let sumSq = 0;
    for (const f of history) {
      if (f.timestampMs < cutoff || f.timestampMs >= frame.timestampMs) continue;
      const lm = visibleLandmark(f, index);
      if (lm === null) continue;
      n += 1;
      sumX += lm.x;
      sumY += lm.y;
      sumSq += lm.x * lm.x + lm.y * lm.y;
    }
    n += 1;
    sumX += cur.x;
    sumY += cur.y;
    sumSq += cur.x * cur.x + cur.y * cur.y;

    if (n < 2) return { unavailable: 'insufficient samples in window' };
    const variance = Math.max(0, sumSq / n - (sumX / n) ** 2 - (sumY / n) ** 2);
    return finite(Math.sqrt(variance) / t.torso);
  };
}
