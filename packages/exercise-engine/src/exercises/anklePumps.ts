/**
 * Ankle pumps — guided/timer-only, lying supine.
 *
 * Pump the ankles up and down continuously for the work interval. The
 * motion is too small and too fast for reliable camera scoring at the
 * current noise floor, so the session runs in `guided` mode: the app
 * drives work/rest intervals and counts them; the engine emits no reps
 * or faults.
 *
 * All numeric defaults are placeholders pending clinician review.
 */

import type { ExerciseDefinition } from '../types.js';
import { BLAZEPOSE } from '../types.js';

export const ANKLE_PUMPS: ExerciseDefinition = {
  id: 'ankle_pumps',
  displayNameKey: 'exercise.ankle_pumps',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE, BLAZEPOSE.LEFT_FOOT_INDEX],
  primaryAngle: {
    a: BLAZEPOSE.LEFT_KNEE,
    vertex: BLAZEPOSE.LEFT_ANKLE,
    b: BLAZEPOSE.LEFT_FOOT_INDEX,
  },
  rules: {
    // Interval target per set (guided mode — no rep machine runs).
    repTargetCount: 5,
  },
  parameters: {
    sets: 2,
    descriptionKey: 'exercise.ankle_pumps.description',
  },
  guided: true,
  guidedWorkSec: 30,
  guidedRestSec: 15,
  cues: [
    'exercise.ankle_pumps.cue.setup',
    'exercise.ankle_pumps.cue.work',
    'exercise.ankle_pumps.cue.rest',
  ],
  // Wellness-safe — visible in the self-serve (self_user) catalog.
  clinicalOnly: false,
  requiresClinicianReview: true,
};
