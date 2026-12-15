/**
 * Side-lying hip abduction — side view, lying on one side.
 *
 * With the top leg straight, raise it away from the stacked bottom leg to
 * the abduction target (~150° shoulder→hip→knee interior, i.e. ~30° of
 * abduction), hold, and lower with control. The roll constraint watches the
 * knee's forward x-offset from the hip (torso-normalized): a leg rolled
 * forward into hip flexion instead of pure abduction drops the offset.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const SIDE_LYING_HIP_ABDUCTION: ExerciseDefinition = {
  id: 'side_lying_hip_abduction',
  displayNameKey: 'exercise.side_lying_hip_abduction',
  side: 'both',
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
    targetAngleDeg: 150,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    minAngleDeg: 120,
    holdMs: 2000,
    repTargetCount: 10,
    maxSpeedDegPerSec: 90,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 180,
    startExcursionDeg: 12,
    returnToleranceDeg: 8,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 3,
    descriptionKey: 'exercise.side_lying_hip_abduction.description',
  },
  smoothing: { minCutoff: 1.0, beta: 0.3 },
  // P1 constraint pipeline: the abduction signal descends toward target.
  increasing: false,
  primarySignal: {
    kind: 'angle',
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  constraints: [
    {
      // Leg rolled forward into hip flexion — the knee's forward x-offset
      // from the hip (torso-normalized) collapses instead of the leg rising
      // in the frontal plane.
      id: 'slh_roll_forward',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_HIP, b: BLAZEPOSE.LEFT_KNEE },
      phases: ['lift', 'hold', 'lower'],
      require: { min: 0.9 },
      dwellMs: 250,
      exitMargin: 0.05,
      severity: 'warning',
      category: 'compensation',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.stack_hips',
      highlightLandmarks: [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE],
    },
    {
      // Knee must stay extended through the raise — the classic bent-knee
      // cheat to lift higher.
      id: 'slh_knee_bend',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 165 },
      dwellMs: 150,
      exitMargin: 5,
      severity: 'warning',
      category: 'form',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.keep_straight',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE],
    },
    {
      // Lift-height floor: the leg must actually reach the abduction band
      // while held (decreasing signal — violation = still above 160°).
      id: 'slh_rom',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['hold'],
      require: { max: 160 },
      dwellMs: 250,
      exitMargin: 4,
      severity: 'info',
      category: 'rom',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.rep_incomplete',
      highlightLandmarks: [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE],
    },
  ],
  // P2 placeholder: per-device noise-floor data pending — guided exercises
  // omit this field entirely (the camera never scores them).
  trackingConfidence: 0.7,
  // Post-op clinical exercise — requires clinician supervision (D6).
  clinicalOnly: true,
  requiresClinicianReview: true,
};
