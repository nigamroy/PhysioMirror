/**
 * Wall squat — side view, standing with the back against a wall.
 *
 * Slide down the wall until the knee flexes to the hold band (~122°
 * interior) and hold. `angle_min` (95°) is a DEPTH LIMIT: deeper than
 * prescribed is a critical safety event. The knees-past-toes proxy watches
 * the knee's forward x-offset from the toe (torso-normalized); a hip
 * fore/aft offset flags weight shift.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const WALL_SQUAT: ExerciseDefinition = {
  id: 'wall_squat',
  displayNameKey: 'exercise.wall_squat',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.LEFT_ANKLE,
    BLAZEPOSE.LEFT_FOOT_INDEX,
  ],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  secondaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  rules: {
    restAngleDeg: 168,
    targetAngleDeg: 122,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    minAngleDeg: 95,
    holdMs: 5000,
    repTargetCount: 8,
    maxSpeedDegPerSec: 90,
    keepStraightToleranceDeg: 30,
    keepStraightReferenceDeg: 170,
    startExcursionDeg: 12,
    returnToleranceDeg: 8,
  },
  parameters: {
    sets: 3,
    secondsUp: 3,
    secondsDown: 3,
    descriptionKey: 'exercise.wall_squat.description',
  },
  smoothing: { minCutoff: 1.0, beta: 0.3 },
  // P1 constraint pipeline: the knee-flexion signal descends into the hold.
  increasing: false,
  primarySignal: {
    kind: 'angle',
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  constraints: [
    {
      // Depth limit — mirrors the angle_min safety rule as a structured
      // safety fault (deeper squat = smaller knee angle).
      id: 'wsq_depth',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 95 },
      dwellMs: 0,
      exitMargin: 5,
      severity: 'critical',
      category: 'safety',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.safety.angle_below_min',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE],
    },
    {
      // Knees past toes — knee forward of the toe marker beyond the
      // prescribed travel (torso-normalized horizontal offset).
      id: 'wsq_knees_forward',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_FOOT_INDEX, b: BLAZEPOSE.LEFT_KNEE },
      phases: ['lift', 'hold', 'lower'],
      require: { max: 0.18 },
      dwellMs: 200,
      exitMargin: 0.05,
      severity: 'warning',
      category: 'form',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.knees_past_toes',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_FOOT_INDEX],
    },
    {
      // Weight shift — hips drifting forward of / far behind the ankles
      // (torso-normalized horizontal offset).
      id: 'wsq_shift',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_ANKLE, b: BLAZEPOSE.LEFT_HIP },
      phases: ['lift', 'hold', 'lower'],
      require: { min: -0.45, max: 0.1 },
      dwellMs: 300,
      exitMargin: 0.05,
      severity: 'warning',
      category: 'form',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.stay_centered',
      highlightLandmarks: [BLAZEPOSE.LEFT_HIP],
    },
    {
      // Depth floor while held — the squat must reach the hold band
      // (decreasing signal — violation = still above 132°).
      id: 'wsq_rom',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      phases: ['hold'],
      require: { max: 132 },
      dwellMs: 250,
      exitMargin: 4,
      severity: 'info',
      category: 'rom',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.rep_incomplete',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE],
    },
  ],
  // P2 placeholder: per-device noise-floor data pending — guided exercises
  // omit this field entirely (the camera never scores them).
  trackingConfidence: 0.7,
  // Post-op clinical exercise — requires clinician supervision (D6).
  clinicalOnly: true,
  requiresClinicianReview: true,
};
