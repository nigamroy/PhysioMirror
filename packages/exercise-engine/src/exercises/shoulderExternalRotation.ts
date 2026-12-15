/**
 * Shoulder external rotation — front view, standing, elbow tucked at ~90°.
 *
 * Rotate the forearm outward while the elbow stays pinned to the torso.
 * The primary signal is ratio-based per the plan: the wrist-to-shoulder
 * horizontal displacement in torso lengths, not a joint angle — a frontal
 * view foreshortens the elbow joint too much to score rotation by angle.
 * The drift constraint watches the elbow's x-offset from the shoulder —
 * flaring the elbow out to swing the wrist is the classic compensation.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const SHOULDER_EXTERNAL_ROTATION: ExerciseDefinition = {
  id: 'shoulder_external_rotation',
  displayNameKey: 'exercise.shoulder_external_rotation',
  side: 'both',
  cameraView: 'front',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.RIGHT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.LEFT_ELBOW,
    BLAZEPOSE.LEFT_WRIST,
  ],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_ELBOW,
    b: BLAZEPOSE.LEFT_WRIST,
  },
  secondaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_SHOULDER,
    b: BLAZEPOSE.LEFT_ELBOW,
  },
  rules: {
    // Primary-signal units are torso lengths, not degrees (see
    // `primarySignal`): rest = wrist under the shoulder, target = forearm
    // rotated out to the side.
    restAngleDeg: 0.0,
    targetAngleDeg: 0.3,
    toleranceDeg: 0.06,
    hysteresisDeg: 0.02,
    holdMs: 1500,
    repTargetCount: 10,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 20,
    startExcursionDeg: 0.08,
    returnToleranceDeg: 0.06,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 2,
    descriptionKey: 'exercise.shoulder_external_rotation.description',
  },
  smoothing: { minCutoff: 1.0, beta: 0.4 },
  // P1 constraint pipeline: wrist lateral displacement rises toward target.
  increasing: true,
  primarySignal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_SHOULDER, b: BLAZEPOSE.LEFT_WRIST },
  constraints: [
    {
      // Elbow drifting off the torso — x-offset from the shoulder beyond
      // the tucked band (torso-normalized).
      id: 'ser_elbow_drift',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_SHOULDER, b: BLAZEPOSE.LEFT_ELBOW },
      phases: ['lift', 'hold', 'lower'],
      require: { max: 0.2 },
      dwellMs: 250,
      exitMargin: 0.03,
      severity: 'warning',
      category: 'compensation',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.elbow_tucked',
      highlightLandmarks: [BLAZEPOSE.LEFT_ELBOW],
    },
    {
      // Rotation floor while held — the wrist must actually travel out by
      // the prescribed torso-normalized displacement.
      id: 'ser_rom',
      signal: { kind: 'deltaX', a: BLAZEPOSE.LEFT_SHOULDER, b: BLAZEPOSE.LEFT_WRIST },
      phases: ['hold'],
      require: { min: 0.24 },
      dwellMs: 250,
      exitMargin: 0.02,
      severity: 'info',
      category: 'rom',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.rep_incomplete',
      highlightLandmarks: [BLAZEPOSE.LEFT_WRIST],
    },
  ],
  // P2 placeholder: per-device noise-floor data pending — guided exercises
  // omit this field entirely (the camera never scores them).
  trackingConfidence: 0.7,
  // Post-op clinical exercise — requires clinician supervision (D6).
  clinicalOnly: true,
  requiresClinicianReview: true,
};
