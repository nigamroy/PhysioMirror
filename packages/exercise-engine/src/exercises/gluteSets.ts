/**
 * Glute sets — guided/timer-only isometric, lying supine.
 *
 * Squeeze the buttocks together and hold — a motionless contraction a
 * camera cannot score, so the session runs in `guided` mode: the app
 * drives work/rest intervals and counts them; the engine emits no reps
 * or faults.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const GLUTE_SETS: ExerciseDefinition = {
  id: 'glute_sets',
  displayNameKey: 'exercise.glute_sets',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [BLAZEPOSE.LEFT_SHOULDER, BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_HIP,
    b: BLAZEPOSE.LEFT_KNEE,
  },
  rules: {
    // Interval target per set (guided mode — no rep machine runs).
    repTargetCount: 10,
  },
  parameters: {
    sets: 3,
    descriptionKey: 'exercise.glute_sets.description',
  },
  guided: true,
  guidedWorkSec: 10,
  guidedRestSec: 10,
  cues: [
    'exercise.glute_sets.cue.setup',
    'exercise.glute_sets.cue.work',
    'exercise.glute_sets.cue.rest',
  ],
  // Wellness-safe — visible in the self-serve (self_user) catalog.
  clinicalOnly: false,
  requiresClinicianReview: true,
};
