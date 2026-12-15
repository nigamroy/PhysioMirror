/**
 * Mini squat — side view, standing.
 *
 * Partial squat from standing (~170°) to the prescribed depth (~145°), then
 * back up. `angle_min` (125°) is a DEPTH LIMIT, not a target: the knee angle
 * falling below it means the patient squatted deeper than prescribed and is
 * a critical safety event. The secondary rule bounds forward trunk lean.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const MINI_SQUAT: ExerciseDefinition = {
  id: 'mini_squat',
  displayNameKey: 'exercise.mini_squat',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.LEFT_ANKLE,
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
    restAngleDeg: 170,
    targetAngleDeg: 145,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    minAngleDeg: 125,
    holdMs: 0,
    repTargetCount: 10,
    maxSpeedDegPerSec: 150,
    keepStraightToleranceDeg: 35,
    keepStraightReferenceDeg: 175,
    // The squat ROM is shallow (~25°); the start excursion stays well inside
    // it so partial attempts register.
    startExcursionDeg: 12,
    returnToleranceDeg: 8,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 2,
    descriptionKey: 'exercise.mini_squat.description',
  },
  // P1 constraint pipeline: the squat descends into the hold (increasing: false).
  increasing: false,
  constraints: [
    {
      // Excess forward trunk lean while squatting.
      id: 'msq_trunk_lean',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['lift', 'hold', 'lower'],
      require: { min: 140 },
      dwellMs: 250,
      exitMargin: 5,
      severity: 'warning',
      category: 'compensation',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.keep_straight',
      highlightLandmarks: [BLAZEPOSE.LEFT_SHOULDER, BLAZEPOSE.LEFT_HIP],
    },
    {
      // Depth limit — mirrors the angle_min safety rule as a structured
      // safety fault (deeper squat = smaller knee angle).
      id: 'msq_depth',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 125 },
      dwellMs: 0,
      exitMargin: 5,
      severity: 'critical',
      category: 'safety',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.safety.angle_below_min',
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
