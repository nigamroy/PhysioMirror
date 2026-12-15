/**
 * Shared test helpers: frames that produce an exact primary joint angle.
 */

import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import {
  correctAspect,
  correctFrame,
  SQUARE_FRAME_GEOMETRY,
  type CorrectedFrame,
  type CorrectedLandmark,
} from '../src/geometry/frame.js';
import { BLAZEPOSE } from '../src/types.js';
import type { ExerciseDefinition, PoseFrame } from '../src/types.js';

export const FRAME_MS = 1000 / 30;

/**
 * Aspect-correct a synthetic frame with square geometry (identity scaling).
 * Engine entry points take {@link CorrectedFrame}; test fixtures are
 * authored in isotropic normalized space, so square is the honest geometry.
 */
export function corrected(frame: PoseFrame): CorrectedFrame {
  return correctFrame(frame, SQUARE_FRAME_GEOMETRY);
}

/** Landmark branded for assignment into a CorrectedFrame's landmarks. */
export function correctedLandmark(x = 0.5, y = 0.5, z = 0, visibility = 1): CorrectedLandmark {
  return correctAspect(makeLandmark(x, y, z, visibility), SQUARE_FRAME_GEOMETRY);
}

/**
 * Extension-style test exercise: rest 90° → target 160°, four-rep goal.
 * Side view; primary angle is a synthetic hip→knee→ankle chain.
 */
export const EXT_DEF: ExerciseDefinition = {
  id: 'test-extension',
  displayNameKey: 'exercise.test_extension',
  side: 'left',
  cameraView: 'side',
  requiredLandmarks: [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  rules: {
    restAngleDeg: 90,
    targetAngleDeg: 160,
    toleranceDeg: 8,
    hysteresisDeg: 4,
    repTargetCount: 4,
    startExcursionDeg: 15,
    returnToleranceDeg: 10,
  },
  parameters: {},
  requiresClinicianReview: true,
};

/**
 * Frame whose primary-angle landmarks produce exactly `thetaDeg` at the
 * vertex. `a` sits at (0.3, 0.5), `vertex` at (0.5, 0.5), and `b` on a ray
 * rotated so the interior angle equals theta. All other landmarks park at
 * the makePoseFrame default (fully visible, centred — which also reads as a
 * valid side view: shoulder x-separation 0).
 */
export function angleFrame(
  def: ExerciseDefinition,
  thetaDeg: number,
  timestampMs: number,
  visibility = 1,
): PoseFrame {
  const { a, vertex, b } = def.primaryAngle;
  const rad = Math.PI - (thetaDeg * Math.PI) / 180;
  return makePoseFrame(timestampMs, {
    [a]: makeLandmark(0.3, 0.5, 0, visibility),
    [vertex]: makeLandmark(0.5, 0.5, 0, visibility),
    [b]: makeLandmark(0.5 + 0.2 * Math.cos(rad), 0.5 + 0.2 * Math.sin(rad), 0, visibility),
  });
}

/** Expand an angle sequence into timestamped frames. */
export function framesOf(
  def: ExerciseDefinition,
  angles: readonly number[],
  startMs = 0,
): PoseFrame[] {
  return angles.map((theta, i) => angleFrame(def, theta, startMs + i * FRAME_MS));
}

/** n copies of the same angle. */
export function holdAngles(angle: number, n: number): number[] {
  return Array.from({ length: n }, () => angle);
}

/** Linear ramp inclusive of both ends. */
export function rampAngles(from: number, to: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => from + ((to - from) * i) / (n - 1));
}

/* ------------------------------------------------------------------ */
/* Constraint-path fixtures (P1): two-joint side-view skeleton         */
/* ------------------------------------------------------------------ */

const DEG = Math.PI / 180;

/** Place `b` so the interior angle at `vertex` toward `a` is `interiorDeg`. */
function rayPoint(
  vertex: [number, number],
  a: [number, number],
  interiorDeg: number,
  len: number,
): [number, number] {
  const dirA = Math.atan2(a[1] - vertex[1], a[0] - vertex[0]);
  const d = dirA + interiorDeg * DEG;
  return [vertex[0] + len * Math.cos(d), vertex[1] + len * Math.sin(d)];
}

const HIP: [number, number] = [0.5, 0.55];
const SHOULDER: [number, number] = [0.28, 0.42];

/**
 * Constraint-path test exercise: SLR-like hold. Primary signal is the hip
 * angle (shoulder–hip–knee), descending 175° → 140°; the `knee_bend`
 * constraint watches the knee angle (hip–knee–ankle) and `blocksHold`.
 */
export const HOLD_DEF: ExerciseDefinition = {
  id: 'test-hold',
  displayNameKey: 'exercise.test_hold',
  side: 'left',
  cameraView: 'side',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.LEFT_ANKLE,
  ],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  secondaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  rules: {
    restAngleDeg: 175,
    targetAngleDeg: 140,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    holdMs: 1000,
    repTargetCount: 5,
    startExcursionDeg: 15,
    returnToleranceDeg: 10,
  },
  parameters: {},
  increasing: false,
  primarySignal: {
    kind: 'angle',
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  constraints: [
    {
      id: 'knee_bend',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 160 },
      dwellMs: 100,
      exitMargin: 5,
      severity: 'warning',
      category: 'form',
      blocksHold: true,
      cueKey: 'feedback.form.keep_straight',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE],
    },
  ],
  requiresClinicianReview: true,
};

/**
 * Side-view frame with independent control of the hip (primary) and knee
 * (secondary) angles. The right side mirrors the left with a small offset so
 * shoulders stay near-coincident — a valid side view for the tracking gate.
 */
export function limbFrame(
  primaryDeg: number,
  kneeDeg: number,
  timestampMs: number,
  visibility = 1,
): PoseFrame {
  const knee = rayPoint(HIP, SHOULDER, primaryDeg, 0.3);
  const ankle = rayPoint(knee, HIP, kneeDeg, 0.25);
  return makePoseFrame(timestampMs, {
    [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(SHOULDER[0], SHOULDER[1], 0, visibility),
    [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(
      SHOULDER[0] + 0.02,
      SHOULDER[1] + 0.005,
      0,
      visibility,
    ),
    [BLAZEPOSE.LEFT_HIP]: makeLandmark(HIP[0], HIP[1], 0, visibility),
    [BLAZEPOSE.RIGHT_HIP]: makeLandmark(HIP[0] + 0.02, HIP[1] + 0.005, 0, visibility),
    [BLAZEPOSE.LEFT_KNEE]: makeLandmark(knee[0], knee[1], 0, visibility),
    [BLAZEPOSE.RIGHT_KNEE]: makeLandmark(knee[0] + 0.02, knee[1] + 0.005, 0, visibility),
    [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(ankle[0], ankle[1], 0, visibility),
    [BLAZEPOSE.RIGHT_ANKLE]: makeLandmark(ankle[0] + 0.02, ankle[1] + 0.005, 0, visibility),
  });
}

/** Expand a (primaryDeg, kneeDeg) sequence into timestamped frames. */
export function limbFrames(
  pairs: ReadonlyArray<readonly [number, number]>,
  startMs = 0,
): PoseFrame[] {
  return pairs.map(([p, k], i) => limbFrame(p, k, startMs + i * FRAME_MS));
}

/** n copies of one (primaryDeg, kneeDeg) pair. */
export function holdPair(primaryDeg: number, kneeDeg: number, n: number): [number, number][] {
  return Array.from({ length: n }, () => [primaryDeg, kneeDeg]);
}

/** Linear ramp of the primary angle at a fixed knee angle. */
export function rampPair(from: number, to: number, kneeDeg: number, n: number): [number, number][] {
  return rampAngles(from, to, n).map((p) => [p, kneeDeg]);
}

/** Set visibility on the given landmarks of a frame (mutates). */
export function dropVisibility(
  frame: PoseFrame,
  indices: readonly number[],
  visibility = 0.2,
): void {
  for (const i of indices) {
    const lm = frame.landmarks[i];
    frame.landmarks[i] = makeLandmark(lm.x, lm.y, lm.z, visibility);
  }
}
