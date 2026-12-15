/**
 * Glute bridge — side view, lying supine with knees bent.
 *
 * Drive the hips up until the shoulder→hip→knee line is near-straight
 * (~170° interior) and hold. The lumbar-arch constraint uses the
 * hip-above-knee offset (torso-normalized) as a proxy for pushing the
 * pelvis past the shoulder–knee line into lumbar hyperextension, and an
 * inter-knee height offset flags an asymmetric push.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const GLUTE_BRIDGE: ExerciseDefinition = {
  id: 'glute_bridge',
  displayNameKey: 'exercise.glute_bridge',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [
    BLAZEPOSE.LEFT_SHOULDER,
    BLAZEPOSE.LEFT_HIP,
    BLAZEPOSE.RIGHT_HIP,
    BLAZEPOSE.LEFT_KNEE,
    BLAZEPOSE.RIGHT_KNEE,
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
    restAngleDeg: 138,
    targetAngleDeg: 170,
    toleranceDeg: 8,
    hysteresisDeg: 4,
    maxAngleDeg: 178,
    holdMs: 3000,
    repTargetCount: 10,
    maxSpeedDegPerSec: 60,
    keepStraightToleranceDeg: 25,
    keepStraightReferenceDeg: 100,
    startExcursionDeg: 10,
    returnToleranceDeg: 8,
  },
  parameters: {
    sets: 3,
    secondsUp: 2,
    secondsDown: 3,
    descriptionKey: 'exercise.glute_bridge.description',
  },
  smoothing: { minCutoff: 1.0, beta: 0.3 },
  // P1 constraint pipeline: the hip-extension signal rises toward target.
  increasing: true,
  primarySignal: {
    kind: 'angle',
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  constraints: [
    {
      // Lumbar arch compensation — the hip pushed above the knee line
      // (torso-normalized vertical offset) instead of a clean extension.
      id: 'gb_arch',
      signal: { kind: 'deltaY', a: BLAZEPOSE.LEFT_KNEE, b: BLAZEPOSE.LEFT_HIP },
      phases: ['lift', 'hold', 'lower'],
      require: { max: 0.05 },
      dwellMs: 200,
      exitMargin: 0.02,
      severity: 'warning',
      category: 'compensation',
      blocksHold: true,
      invalidatesRep: false,
      cueKey: 'feedback.form.lower_hips',
      highlightLandmarks: [BLAZEPOSE.LEFT_HIP],
    },
    {
      // Asymmetric push — one knee climbing higher than the other.
      id: 'gb_asymmetry',
      signal: { kind: 'deltaY', a: BLAZEPOSE.RIGHT_KNEE, b: BLAZEPOSE.LEFT_KNEE },
      phases: ['lift', 'hold', 'lower'],
      require: { min: -0.06, max: 0.06 },
      dwellMs: 250,
      exitMargin: 0.02,
      severity: 'warning',
      category: 'form',
      blocksHold: false,
      invalidatesRep: false,
      cueKey: 'feedback.form.push_evenly',
      highlightLandmarks: [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.RIGHT_KNEE],
    },
    {
      // Hold-depth floor: the hip must actually reach extension while held.
      id: 'gb_rom',
      signal: {
        kind: 'angle',
        a: BLAZEPOSE.LEFT_SHOULDER,
        vertex: BLAZEPOSE.LEFT_HIP,
        b: BLAZEPOSE.LEFT_KNEE,
      },
      phases: ['hold'],
      require: { min: 160 },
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
