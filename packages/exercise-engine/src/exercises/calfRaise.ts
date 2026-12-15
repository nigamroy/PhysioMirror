/**
 * Calf raise (heel raise) — front view, standing.
 *
 * Rise onto the balls of the feet and lower with control. The primary
 * signal is the heel's vertical offset above the toe marker in torso
 * lengths (heel-y vs toe-y), not a joint angle — ankle plantarflexion is
 * barely visible in a frontal view. An inversion proxy watches the
 * toe-vs-heel horizontal offset collapsing as the foot rolls.
 *
 * NOISE-FLOOR-GATED (P2): heel vertical excursion is near the landmark
 * noise floor on the `lite` bundle. This stays camera-scored for now, but a
 * plan decision may demote it to guided-only if P2 noise-floor data shows
 * heel jitter > ~0.03 torso-lengths.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const CALF_RAISE: ExerciseDefinition = {
  id: 'calf_raise',
  displayNameKey: 'exercise.calf_raise',
  side: 'both',
  cameraView: 'front',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.RIGHT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.RIGHT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.LEFT_ANKLE,
    BLAZEPOSE.LEFT_HEEL,
    BLAZEPOSE.LEFT_FOOT_INDEX,
  ],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_KNEE,
    vertex: BLAZEPOSE.LEFT_ANKLE,
    b: BLAZEPOSE.LEFT_FOOT_INDEX,
  },
  secondaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  rules: {
    // Primary-signal units are torso lengths, not degrees (see
    // `primarySignal`): rest = heel planted at toe level, target = risen.
    restAngleDeg: 0.04,
    targetAngleDeg: 0.2,
    toleranceDeg: 0.05,
    hysteresisDeg: 0.02,
    holdMs: 1500,
    repTargetCount: 12,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 175,
    startExcursionDeg: 0.06,
    returnToleranceDeg: 0.04,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 2,
    descriptionKey: 'exercise.calf_raise.description',
  },
  // Heel-y is noise-floor-adjacent — bias the filter toward jitter
  // suppression over responsiveness until P2 data lands.
  smoothing: { minCutoff: 0.8, beta: 0.2 },
  // P1 constraint pipeline: heel rise climbs toward the target offset.
  increasing: true,
  primarySignal: { kind: 'deltaY', a: BLAZEPOSE.LEFT_FOOT_INDEX, b: BLAZEPOSE.LEFT_HEEL },
  constraints: [
    {
      // Knee must stay extended through the rise — bending the knees is a
      // cheat for lift height.
      id: 'cr_knee_bend',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_HIP,
        vertex: BLAZEPOSE.LEFT_KNEE,
        b: BLAZEPOSE.LEFT_ANKLE,
      },
      require: { min: 160 },
      dwellMs: 150,
      exitMargin: 5,
      severity: 'warning',
      category: 'form',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.keep_straight',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE],
    },
    {
      // Ankle inversion/eversion proxy — the toe marker drifts toward the
      // heel in image-x as the foot rolls onto its edge.
      id: 'cr_inversion',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_HEEL, b: BLAZEPOSE.LEFT_FOOT_INDEX },
      phases: ['lift', 'hold', 'lower'],
      require: { min: 0.1, max: 0.35 },
      dwellMs: 250,
      exitMargin: 0.03,
      severity: 'warning',
      category: 'form',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.keep_foot_straight',
      highlightLandmarks: [BLAZEPOSE.LEFT_HEEL, BLAZEPOSE.LEFT_FOOT_INDEX],
    },
    {
      // Rise-height floor while held — the heel must actually leave the
      // floor by the prescribed torso-normalized offset.
      id: 'cr_rise',
      signal: { kind: 'deltaY', a: BLAZEPOSE.LEFT_FOOT_INDEX, b: BLAZEPOSE.LEFT_HEEL },
      phases: ['hold'],
      require: { min: 0.15 },
      dwellMs: 250,
      exitMargin: 0.02,
      severity: 'info',
      category: 'rom',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.rep_incomplete',
      highlightLandmarks: [BLAZEPOSE.LEFT_HEEL],
    },
  ],
  // P2 placeholder: per-device noise-floor data pending — guided exercises
  // omit this field entirely (the camera never scores them).
  trackingConfidence: 0.7,
  // Wellness-safe — visible in the self-serve (self_user) catalog.
  clinicalOnly: false,
  requiresClinicianReview: true,
};
