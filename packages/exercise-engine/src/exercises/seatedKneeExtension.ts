/**
 * Seated knee extension — side view, seated.
 *
 * From a flexed start (~100°), extend the knee toward the target (~165°),
 * hold for the prescribed time, return with control. Safety ceiling guards
 * against hyperextension; the secondary rule keeps the seated hip angle
 * (trunk vs thigh, ~95°) from drifting — i.e. no leaning back to cheat.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const SEATED_KNEE_EXTENSION: ExerciseDefinition = {
  id: 'seated_knee_extension',
  displayNameKey: 'exercise.seated_knee_extension',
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
    restAngleDeg: 100,
    targetAngleDeg: 165,
    toleranceDeg: 8,
    hysteresisDeg: 4,
    maxAngleDeg: 175,
    holdMs: 2000,
    repTargetCount: 10,
    maxSpeedDegPerSec: 180,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 95,
    startExcursionDeg: 15,
    returnToleranceDeg: 10,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 2,
    descriptionKey: 'exercise.seated_knee_extension.description',
  },
  // P1 constraint pipeline: the knee-extension signal rises toward target.
  increasing: true,
  constraints: [
    {
      // Leaning back to cheat the extension — watches the trunk while the
      // leg is moving/holding.
      id: 'ske_trunk_lean',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['lift', 'lower'],
      require: { min: 80, max: 110 },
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
      // Hold-depth floor: the knee must actually reach extension while held.
      id: 'ske_rom',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      phases: ['hold'],
      require: { min: 157 },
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
