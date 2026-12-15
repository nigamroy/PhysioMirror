/**
 * "How to do it" content for the plan-detail screen.
 *
 * Maps the seeded template keys (`PlanItemOut.exercise_template_id` →
 * `ExerciseTemplateOut.key`) to bundled illustrations and the per-step i18n
 * keys under `instructions.<id>.step<N>` (merged from
 * src/i18n/*.instructions.json — flat files, one key per step).
 *
 * Step copy is generic movement guidance only — no thresholds or clinical
 * advice; the clinician's plan and parameter overrides always win.
 */
import type { ImageSourcePropType } from 'react-native';

export const EXERCISE_IDS = [
  'seated_knee_extension',
  'heel_slide',
  'straight_leg_raise',
  'mini_squat',
  'glute_bridge',
  'side_lying_hip_abduction',
  'standing_hip_flexion',
  'wall_squat',
  'calf_raise',
  'shoulder_external_rotation',
  'quad_sets',
  'ankle_pumps',
  'glute_sets',
] as const;
export type ExerciseId = (typeof EXERCISE_IDS)[number];

export function isExerciseId(key: string | null | undefined): key is ExerciseId {
  return (EXERCISE_IDS as readonly string[]).includes(key ?? '');
}

/** Number of numbered steps each exercise's instructions carry. */
const STEP_COUNTS: Record<ExerciseId, number> = {
  seated_knee_extension: 5,
  heel_slide: 5,
  straight_leg_raise: 5,
  mini_squat: 5,
  glute_bridge: 5,
  side_lying_hip_abduction: 5,
  standing_hip_flexion: 5,
  wall_squat: 5,
  calf_raise: 5,
  shoulder_external_rotation: 5,
  quad_sets: 5,
  ankle_pumps: 5,
  glute_sets: 5,
};

/** Ordered i18n keys for the exercise's numbered steps. */
export function instructionStepKeys(id: ExerciseId): string[] {
  return Array.from({ length: STEP_COUNTS[id] }, (_, i) => `instructions.${id}.step${i + 1}`);
}

/**
 * Static requires — Metro bundles only literals, so the record spells out
 * every path (asset filenames match the template keys).
 */
export const EXERCISE_ILLUSTRATIONS: Record<ExerciseId, ImageSourcePropType> = {
  seated_knee_extension: require('../../assets/illustrations/seated_knee_extension.png'),
  heel_slide: require('../../assets/illustrations/heel_slide.png'),
  straight_leg_raise: require('../../assets/illustrations/straight_leg_raise.png'),
  mini_squat: require('../../assets/illustrations/mini_squat.png'),
  glute_bridge: require('../../assets/illustrations/glute_bridge.png'),
  side_lying_hip_abduction: require('../../assets/illustrations/side_lying_hip_abduction.png'),
  standing_hip_flexion: require('../../assets/illustrations/standing_hip_flexion.png'),
  wall_squat: require('../../assets/illustrations/wall_squat.png'),
  calf_raise: require('../../assets/illustrations/calf_raise.png'),
  shoulder_external_rotation: require('../../assets/illustrations/shoulder_external_rotation.png'),
  quad_sets: require('../../assets/illustrations/quad_sets.png'),
  ankle_pumps: require('../../assets/illustrations/ankle_pumps.png'),
  glute_sets: require('../../assets/illustrations/glute_sets.png'),
};

/**
 * Per-step illustrations for the exercise-library detail screen: three
 * images per exercise, keyed `steps/<id>_<1..3>.png`. Step copy comes from
 * {@linkcode instructionStepKeys}; the first three steps carry an image,
 * later steps render text-only. Static requires for the same Metro reason
 * as {@linkcode EXERCISE_ILLUSTRATIONS}.
 */
export const STEP_ILLUSTRATIONS: Record<ExerciseId, ImageSourcePropType[]> = {
  seated_knee_extension: [
    require('../../assets/illustrations/steps/seated_knee_extension_1.png'),
    require('../../assets/illustrations/steps/seated_knee_extension_2.png'),
    require('../../assets/illustrations/steps/seated_knee_extension_3.png'),
  ],
  heel_slide: [
    require('../../assets/illustrations/steps/heel_slide_1.png'),
    require('../../assets/illustrations/steps/heel_slide_2.png'),
    require('../../assets/illustrations/steps/heel_slide_3.png'),
  ],
  straight_leg_raise: [
    require('../../assets/illustrations/steps/straight_leg_raise_1.png'),
    require('../../assets/illustrations/steps/straight_leg_raise_2.png'),
    require('../../assets/illustrations/steps/straight_leg_raise_3.png'),
  ],
  mini_squat: [
    require('../../assets/illustrations/steps/mini_squat_1.png'),
    require('../../assets/illustrations/steps/mini_squat_2.png'),
    require('../../assets/illustrations/steps/mini_squat_3.png'),
  ],
  glute_bridge: [
    require('../../assets/illustrations/steps/glute_bridge_1.png'),
    require('../../assets/illustrations/steps/glute_bridge_2.png'),
    require('../../assets/illustrations/steps/glute_bridge_3.png'),
  ],
  side_lying_hip_abduction: [
    require('../../assets/illustrations/steps/side_lying_hip_abduction_1.png'),
    require('../../assets/illustrations/steps/side_lying_hip_abduction_2.png'),
    require('../../assets/illustrations/steps/side_lying_hip_abduction_3.png'),
  ],
  standing_hip_flexion: [
    require('../../assets/illustrations/steps/standing_hip_flexion_1.png'),
    require('../../assets/illustrations/steps/standing_hip_flexion_2.png'),
    require('../../assets/illustrations/steps/standing_hip_flexion_3.png'),
  ],
  wall_squat: [
    require('../../assets/illustrations/steps/wall_squat_1.png'),
    require('../../assets/illustrations/steps/wall_squat_2.png'),
    require('../../assets/illustrations/steps/wall_squat_3.png'),
  ],
  calf_raise: [
    require('../../assets/illustrations/steps/calf_raise_1.png'),
    require('../../assets/illustrations/steps/calf_raise_2.png'),
    require('../../assets/illustrations/steps/calf_raise_3.png'),
  ],
  shoulder_external_rotation: [
    require('../../assets/illustrations/steps/shoulder_external_rotation_1.png'),
    require('../../assets/illustrations/steps/shoulder_external_rotation_2.png'),
    require('../../assets/illustrations/steps/shoulder_external_rotation_3.png'),
  ],
  quad_sets: [
    require('../../assets/illustrations/steps/quad_sets_1.png'),
    require('../../assets/illustrations/steps/quad_sets_2.png'),
    require('../../assets/illustrations/steps/quad_sets_3.png'),
  ],
  ankle_pumps: [
    require('../../assets/illustrations/steps/ankle_pumps_1.png'),
    require('../../assets/illustrations/steps/ankle_pumps_2.png'),
    require('../../assets/illustrations/steps/ankle_pumps_3.png'),
  ],
  glute_sets: [
    require('../../assets/illustrations/steps/glute_sets_1.png'),
    require('../../assets/illustrations/steps/glute_sets_2.png'),
    require('../../assets/illustrations/steps/glute_sets_3.png'),
  ],
};
