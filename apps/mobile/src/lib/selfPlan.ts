/**
 * Self-serve plan authoring (Phase 7 / D6): a `self_user` builds their own
 * wellness plan from the exercise catalog — POST /plans when no plan exists
 * yet, PUT /plans/{id} appending a PlanItemIn afterwards. The API restricts
 * self-serve writes to `patient_id == self`; patients' plans stay
 * clinician-authored.
 */
import { EXERCISE_DEFINITIONS } from '@physiomirror/exercise-engine';

import {
  createPlan,
  updatePlan,
  type ExerciseTemplateOut,
  type PlanItemIn,
  type PlanOut,
} from './client';

/** Default dose for a self-picked catalog exercise — wellness-level, not clinical. */
export const SELF_PLAN_DEFAULTS = {
  side: 'both',
  sets: 3,
  reps: 10,
  hold_seconds: 0,
  frequency_per_day: 1,
} as const;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** PlanItemOut → PlanItemIn (PUT replaces the whole items list). */
function itemToInput(item: PlanOut['items'][number]): PlanItemIn {
  return {
    exercise_template_id: item.exercise_template_id,
    side: item.side,
    sets: item.sets,
    reps: item.reps,
    hold_seconds: item.hold_seconds,
    frequency_per_day: item.frequency_per_day,
    parameter_overrides: item.parameter_overrides,
  };
}

// --- wellness catalog gate (D6) -------------------------------------------
// A `self_user` may only browse/add non-clinical exercises. The server
// filters its template list too — these helpers are the defensive local
// layer and fail closed: anything not explicitly `clinicalOnly: false`
// stays hidden.

/** True only when a definition blob carries `clinicalOnly: false`. */
export function isWellnessDefinition(definition: unknown): boolean {
  return (
    typeof definition === 'object' &&
    definition !== null &&
    (definition as { clinicalOnly?: unknown }).clinicalOnly === false
  );
}

/** Drop clinical templates — applied to `ExerciseTemplateOut.definition`. */
export function wellnessTemplates(
  templates: readonly ExerciseTemplateOut[],
): ExerciseTemplateOut[] {
  return templates.filter((tpl) => isWellnessDefinition(tpl.definition));
}

/** True when the bundled engine definition for `id` is wellness-safe. */
export function isWellnessExerciseId(id: string | null | undefined): boolean {
  const def = EXERCISE_DEFINITIONS.find((d) => d.id === id);
  return def !== undefined && isWellnessDefinition(def);
}

/** Bundled catalog ids a self-serve user may browse (`clinicalOnly: false`). */
export const WELLNESS_EXERCISE_IDS: string[] = EXERCISE_DEFINITIONS.filter(
  (def) => def.clinicalOnly === false,
).map((def) => def.id);

/**
 * Add one exercise template to the self-serve user's plan. Creates the plan
 * (status `active`, starting today) when none exists, otherwise appends a
 * new item via the update endpoint. Returns the server's PlanOut.
 */
export async function addExerciseToSelfPlan(args: {
  patientId: string;
  plan: PlanOut | null;
  exerciseTemplateId: string;
  /** yyyy-mm-dd override for tests. */
  today?: string;
}): Promise<PlanOut> {
  const { patientId, plan, exerciseTemplateId } = args;
  const newItem: PlanItemIn = {
    exercise_template_id: exerciseTemplateId,
    ...SELF_PLAN_DEFAULTS,
  };
  if (!plan) {
    return createPlan({
      patient_id: patientId,
      start_date: args.today ?? todayIso(),
      status: 'active',
      items: [newItem],
    });
  }
  return updatePlan(plan.id, {
    items: [...plan.items.map(itemToInput), newItem],
  });
}
