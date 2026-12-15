/**
 * Standing hip flexion (marching) — front view, standing.
 *
 * Raise one knee toward hip height and lower with control. The primary
 * signal is the knee-vs-hip vertical offset in torso lengths (0 = knee at
 * hip level), not a joint angle — frontal-plane lift height is the
 * clinician-meaningful quantity. Pelvic obliquity (inter-hip vertical
 * offset) and shoulder tilt flag pelvic drop / trunk lean while the leg is
 * up.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const STANDING_HIP_FLEXION: ExerciseDefinition = {
  id: 'standing_hip_flexion',
  displayNameKey: 'exercise.standing_hip_flexion',
  side: 'both',
  cameraView: 'front',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.RIGHT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.RIGHT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.LEFT_ANKLE,
  ],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  rules: {
    // Primary-signal units are torso lengths, not degrees (see
    // `primarySignal`): rest = knee well below hip, target = knee at hip.
    restAngleDeg: -0.8,
    targetAngleDeg: 0.0,
    toleranceDeg: 0.12,
    hysteresisDeg: 0.04,
    holdMs: 1000,
    repTargetCount: 10,
    startExcursionDeg: 0.15,
    returnToleranceDeg: 0.12,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 2,
    descriptionKey: 'exercise.standing_hip_flexion.description',
  },
  smoothing: { minCutoff: 1.0, beta: 0.5 },
  // P1 constraint pipeline: knee height rises toward the hip level.
  increasing: true,
  primarySignal: { kind: 'deltaY', a: BLAZEPOSE.LEFT_HIP, b: BLAZEPOSE.LEFT_KNEE },
  constraints: [
    {
      // Pelvic drop — the unsupported side of the pelvis sags while the
      // knee is up (inter-hip vertical offset, torso-normalized).
      id: 'shf_pelvic_level',
      signal: { kind: 'deltaY', a: BLAZEPOSE.RIGHT_HIP, b: BLAZEPOSE.LEFT_HIP },
      phases: ['lift', 'hold', 'lower'],
      require: { min: -0.06, max: 0.06 },
      dwellMs: 250,
      exitMargin: 0.02,
      severity: 'warning',
      category: 'compensation',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.level_pelvis',
      highlightLandmarks: [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.RIGHT_HIP],
    },
    {
      // Trunk lean — shoulders tilt to hitch the knee up.
      id: 'shf_trunk_lean',
      signal: { kind: 'deltaY', a: BLAZEPOSE.RIGHT_SHOULDER, b: BLAZEPOSE.LEFT_SHOULDER },
      phases: ['lift', 'hold', 'lower'],
      require: { min: -0.08, max: 0.08 },
      dwellMs: 250,
      exitMargin: 0.02,
      severity: 'warning',
      category: 'compensation',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.stay_upright',
      highlightLandmarks: [BLAZEPOSE.LEFT_SHOULDER, BLAZEPOSE.RIGHT_SHOULDER],
    },
    {
      // Knee-height floor while held — the knee must reach hip level.
      id: 'shf_height',
      signal: { kind: 'deltaY', a: BLAZEPOSE.LEFT_HIP, b: BLAZEPOSE.LEFT_KNEE },
      phases: ['hold'],
      require: { min: -0.08 },
      dwellMs: 250,
      exitMargin: 0.02,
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
