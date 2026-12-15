/**
 * In-memory fixture builders, exported under
 * `@physiomirror/exercise-engine/fixtures` so app and service tests can build
 * synthetic pose data without duplicating the BlazePose layout.
 *
 * For recorded JSON landmark sequences, see the repo-level `fixtures/`
 * directory (Phase 1 wires those into replay tests).
 */

import type { Landmark, PoseFrame, PoseLandmarks } from '../types.js';
import { BLAZEPOSE_LANDMARK_COUNT } from '../types.js';
import {
  correctFrame,
  SQUARE_FRAME_GEOMETRY,
  type CorrectedFrame,
  type FrameGeometry,
} from '../geometry/frame.js';

export * from './generate.js';

/** Build a landmark; defaults to centered, fully visible. */
export function makeLandmark(x = 0.5, y = 0.5, z = 0, visibility = 1): Landmark {
  return { x, y, z, visibility };
}

/**
 * Build a full 33-landmark frame at `timestampMs`.
 *
 * `overrides` is a map from landmark index (use {@link BLAZEPOSE} constants)
 * to the landmark to place there; every other index gets the default.
 */
export function makePoseFrame(
  timestampMs = 0,
  overrides: Readonly<Record<number, Landmark>> = {},
): PoseFrame {
  const landmarks = Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) =>
    overrides[i] !== undefined ? overrides[i] : makeLandmark(),
  ) as PoseLandmarks;
  return { landmarks, timestampMs };
}

/**
 * Same as {@link makePoseFrame} but aspect-corrected — the type engine
 * entry points (`evaluateRules`, `RepStateMachine.update`, positioning)
 * require. Defaults to square geometry (correction = identity).
 */
export function makeCorrectedFrame(
  timestampMs = 0,
  overrides: Readonly<Record<number, Landmark>> = {},
  geo: FrameGeometry = SQUARE_FRAME_GEOMETRY,
): CorrectedFrame {
  return correctFrame(makePoseFrame(timestampMs, overrides), geo);
}
