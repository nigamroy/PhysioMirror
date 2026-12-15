/**
 * Torso-length normalization (P0-T2).
 *
 * {@link torsoLength} measures the shoulder→hip trunk distance in
 * aspect-corrected units — the engine's body-relative ruler. All
 * distance-like signals divide by it so thresholds are invariant to how
 * far the patient stands from the camera.
 *
 * A `null` return is a tracking failure signal, never a zero: callers
 * must treat it as "cannot measure", not as a zero-length torso.
 */

import { BLAZEPOSE } from '../types.js';
import { DEFAULT_VISIBILITY_THRESHOLD } from '../visibility.js';
import type { CorrectedFrame } from './frame.js';

/** dist(shoulder→hip) for one side, or null when either endpoint fails the gate. */
function sideTorso(
  frame: CorrectedFrame,
  shoulder: number,
  hip: number,
  threshold: number,
): number | null {
  const s = frame.landmarks[shoulder];
  const h = frame.landmarks[hip];
  if (s === undefined || h === undefined || s.visibility < threshold || h.visibility < threshold) {
    return null;
  }
  const d = Math.hypot(h.x - s.x, h.y - s.y);
  // A zero/degenerate trunk length is a tracking artifact, not a body.
  return Number.isFinite(d) && d > 0 ? d : null;
}

/**
 * Mean of the two shoulder→hip distances (left 11→23, right 12→24) in
 * corrected space, using only sides whose landmarks pass the visibility
 * gate. Both sides gated out → `null` (tracking failure — never zero).
 */
export function torsoLength(
  frame: CorrectedFrame,
  visibilityThreshold: number = DEFAULT_VISIBILITY_THRESHOLD,
): number | null {
  const left = sideTorso(frame, BLAZEPOSE.LEFT_SHOULDER, BLAZEPOSE.LEFT_HIP, visibilityThreshold);
  const right = sideTorso(
    frame,
    BLAZEPOSE.RIGHT_SHOULDER,
    BLAZEPOSE.RIGHT_HIP,
    visibilityThreshold,
  );
  if (left === null) {
    return right;
  }
  if (right === null) {
    return left;
  }
  return (left + right) / 2;
}
