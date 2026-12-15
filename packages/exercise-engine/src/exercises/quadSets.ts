/**
 * Quad sets — guided/timer-only isometric, lying supine.
 *
 * Tighten the thigh to press the knee down into the surface and hold — a
 * motionless contraction a camera cannot score, so the session runs in
 * `guided` mode: the app drives work/rest intervals and counts them; the
 * engine emits no reps or faults.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const QUAD_SETS: ExerciseDefinition = {
  id: 'quad_sets',
  displayNameKey: 'exercise.quad_sets',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  rules: {
    // Interval target per set (guided mode — no rep machine runs).
    repTargetCount: 10,
  },
  parameters: {
    sets: 3,
    descriptionKey: 'exercise.quad_sets.description',
  },
  guided: true,
  guidedWorkSec: 10,
  guidedRestSec: 10,
  cues: [
    'exercise.quad_sets.cue.setup',
    'exercise.quad_sets.cue.work',
    'exercise.quad_sets.cue.rest',
  ],
  // Wellness-safe — visible in the self-serve (self_user) catalog.
  clinicalOnly: false,
  requiresClinicianReview: true,
};
