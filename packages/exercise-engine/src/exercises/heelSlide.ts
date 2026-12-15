/**
 * Heel slide — side view, lying supine.
 *
 * From near-full extension (~170°), slide the heel toward the body to the
 * flexion target (~110°), then return. `angle_min` (85°) is a safety floor:
 * flexing past it is a critical event. The secondary rule keeps the hip
 * near-straight so the rep is knee flexion, not hip hiking.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const HEEL_SLIDE: ExerciseDefinition = {
  id: 'heel_slide',
  displayNameKey: 'exercise.heel_slide',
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
    targetAngleDeg: 110,
    toleranceDeg: 10,
    hysteresisDeg: 4,
    minAngleDeg: 85,
    holdMs: 0,
    repTargetCount: 10,
    maxSpeedDegPerSec: 120,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 180,
    startExcursionDeg: 15,
    returnToleranceDeg: 10,
  },
  parameters: {
    sets: 3,
    secondsUp: 3,
    secondsDown: 3,
    descriptionKey: 'exercise.heel_slide.description',
  },
  // P1 constraint pipeline: the knee-flexion signal descends toward target.
  increasing: false,
  constraints: [
    {
      // Hip hiking instead of knee flexion — the trunk must stay straight.
      id: 'hs_hip_hike',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['lift', 'lower'],
      require: { min: 165 },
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
      // Flexion depth floor — mirrors the angle_min safety rule as a
      // structured safety fault.
      id: 'hs_depth',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 85 },
      dwellMs: 0,
      exitMargin: 5,
      severity: 'critical',
      category: 'safety',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.safety.angle_below_min',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE],
    },
  ],
  // P2 placeholder: per-device noise-floor data pending — guided exercises
  // omit this field entirely (the camera never scores them).
  trackingConfidence: 0.7,
  // Post-op clinical exercise — requires clinician supervision (D6).
  clinicalOnly: true,
  requiresClinicianReview: true,
};
