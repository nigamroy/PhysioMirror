/**
 * Straight leg raise — side view, lying supine.
 *
 * With the knee held straight, raise the leg to the target hip angle
 * (~140° interior, i.e. ~40° of raise) and lower with control. `angle_min`
 * (115°) caps the raise; `keep_straight` on the knee catches the classic
 * form fault of bending the knee to lift higher.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const STRAIGHT_LEG_RAISE: ExerciseDefinition = {
  id: 'straight_leg_raise',
  displayNameKey: 'exercise.straight_leg_raise',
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
    targetAngleDeg: 140,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    minAngleDeg: 115,
    holdMs: 0,
    repTargetCount: 10,
    maxSpeedDegPerSec: 90,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 180,
    startExcursionDeg: 15,
    returnToleranceDeg: 10,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 3,
    descriptionKey: 'exercise.straight_leg_raise.description',
  },
  // P1 constraint pipeline: the hip-flexion signal descends toward target.
  increasing: false,
  constraints: [
    {
      id: 'slr_knee_bend',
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
      id: 'slr_rom',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['hold'],
      require: { min: 130 },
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
