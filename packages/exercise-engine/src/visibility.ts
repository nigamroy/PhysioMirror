/**
 * Visibility gating: decide whether a frame is good enough to reason about
 * before the rep state machine or rules engine touches it.
 */

import type { PoseFrame } from './types.js';

/** Default minimum landmark confidence (MediaPipe `visibility`). */
export const DEFAULT_VISIBILITY_THRESHOLD = 0.6;

/**
 * True iff every landmark in `indices` exists in the frame and has
 * `visibility >= threshold`.
 *
 * An empty `indices` list trivially passes. Out-of-range indices fail closed
 * (treated as not visible) so a bad exercise definition can never crash the
 * pipeline — it just never counts reps.
 */
export function requiredLandmarksVisible(
  frame: PoseFrame,
  indices: readonly number[],
  threshold: number = DEFAULT_VISIBILITY_THRESHOLD,
): boolean {
  return indices.every((i) => {
    const lm: { visibility: number } | undefined = frame.landmarks[i];
    return lm !== undefined && lm.visibility >= threshold;
  });
}
