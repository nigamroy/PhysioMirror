/**
 * Exercise definitions shipped with the engine.
 *
 * The catalogue is **data, not code**: each entry is a typed
 * {@link ExerciseDefinition} carrying clinician-reviewable rules and
 * placeholder defaults (`requiresClinicianReview: true`). The app mirrors
 * `left`-side landmark indices for right-side prescriptions.
 *
 * Phase 4 adds six more camera-scored definitions and three `guided`
 * isometrics — timer-only exercises a camera cannot score (no phase
 * machine, no constraints, no rep claims).
 *
 * See `docs/EXERCISES.md` for the clinical rationale behind each rule set.
 */

import type { ExerciseDefinition } from '../types.js';
import { SEATED_KNEE_EXTENSION } from './seatedKneeExtension.js';
import { HEEL_SLIDE } from './heelSlide.js';
import { STRAIGHT_LEG_RAISE } from './straightLegRaise.js';
import { MINI_SQUAT } from './miniSquat.js';
import { GLUTE_BRIDGE } from './gluteBridge.js';
import { SIDE_LYING_HIP_ABDUCTION } from './sideLyingHipAbduction.js';
import { STANDING_HIP_FLEXION } from './standingHipFlexion.js';
import { WALL_SQUAT } from './wallSquat.js';
import { CALF_RAISE } from './calfRaise.js';
import { SHOULDER_EXTERNAL_ROTATION } from './shoulderExternalRotation.js';
import { QUAD_SETS } from './quadSets.js';
import { ANKLE_PUMPS } from './anklePumps.js';
import { GLUTE_SETS } from './gluteSets.js';

export { SEATED_KNEE_EXTENSION } from './seatedKneeExtension.js';
export { HEEL_SLIDE } from './heelSlide.js';
export { STRAIGHT_LEG_RAISE } from './straightLegRaise.js';
export { MINI_SQUAT } from './miniSquat.js';
export { GLUTE_BRIDGE } from './gluteBridge.js';
export { SIDE_LYING_HIP_ABDUCTION } from './sideLyingHipAbduction.js';
export { STANDING_HIP_FLEXION } from './standingHipFlexion.js';
export { WALL_SQUAT } from './wallSquat.js';
export { CALF_RAISE } from './calfRaise.js';
export { SHOULDER_EXTERNAL_ROTATION } from './shoulderExternalRotation.js';
export { QUAD_SETS } from './quadSets.js';
export { ANKLE_PUMPS } from './anklePumps.js';
export { GLUTE_SETS } from './gluteSets.js';

export const EXERCISE_DEFINITIONS: ExerciseDefinition[] = [
  SEATED_KNEE_EXTENSION,
  HEEL_SLIDE,
  STRAIGHT_LEG_RAISE,
  MINI_SQUAT,
  GLUTE_BRIDGE,
  SIDE_LYING_HIP_ABDUCTION,
  STANDING_HIP_FLEXION,
  WALL_SQUAT,
  CALF_RAISE,
  SHOULDER_EXTERNAL_ROTATION,
  QUAD_SETS,
  ANKLE_PUMPS,
  GLUTE_SETS,
];
