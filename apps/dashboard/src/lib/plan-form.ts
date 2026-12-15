/**
 * Pure helpers for the plan editor — form state ⇄ API payloads.
 * Kept framework-free so vitest can exercise the payload logic directly.
 */
import { isoDateDaysAgo } from './format';
import type { PlanItemIn, PlanOut, PlanStatus, PlanUpdate, Side } from './types';

export function isoDateToday(): string {
  return isoDateDaysAgo(0);
}

/** One editable plan item. `overrides` holds the clinician-entered values
 * keyed by template `rules` field (e.g. "targetAngleDeg"); empty strings
 * mean "use the template default" and are dropped from the payload. */
export interface PlanItemForm {
  exercise_template_id: string;
  side: Side;
  sets: string;
  reps: string;
  hold_seconds: string;
  frequency_per_day: string;
  overrides: Record<string, string>;
}

export interface PlanFormState {
  start_date: string;
  end_date: string; // "" → null
  status: PlanStatus;
  items: PlanItemForm[];
}

export function emptyItemForm(): PlanItemForm {
  return {
    exercise_template_id: '',
    side: 'both',
    sets: '3',
    reps: '10',
    hold_seconds: '0',
    frequency_per_day: '1',
    overrides: {},
  };
}

export function planToForm(plan: PlanOut): PlanFormState {
  return {
    start_date: plan.start_date,
    end_date: plan.end_date ?? '',
    status: plan.status,
    items: plan.items.map((item) => ({
      exercise_template_id: item.exercise_template_id,
      side: item.side,
      sets: String(item.sets),
      reps: String(item.reps),
      hold_seconds: String(item.hold_seconds),
      frequency_per_day: String(item.frequency_per_day),
      overrides: Object.fromEntries(
        Object.entries(item.parameter_overrides ?? {}).map(([k, v]) => [k, String(v)]),
      ),
    })),
  };
}

export function emptyPlanForm(startDate: string): PlanFormState {
  return { start_date: startDate, end_date: '', status: 'draft', items: [] };
}

/* ---------------------------------------------------------------------------
 * Constraint-authoring bounds (Sanchalan P7-T8 area). Well-known
 * `parameter_overrides` keys mirror the engine's `ExerciseRulesSchema`
 * (packages/exercise-schema/src/definition.ts) with sane UI ceilings; keys
 * not listed here pass through as any finite number, matching the schema's
 * `catchall(z.number())`.
 * ------------------------------------------------------------------------ */

export interface OverrideBound {
  min: number;
  max: number;
  integer?: boolean;
  /** Display unit for the range hint (angles render with °). */
  unit?: string;
}

export const OVERRIDE_BOUNDS: Record<string, OverrideBound> = {
  targetAngleDeg: { min: 0, max: 180, unit: '°' },
  minAngleDeg: { min: 0, max: 180, unit: '°' },
  maxAngleDeg: { min: 0, max: 180, unit: '°' },
  restAngleDeg: { min: 0, max: 180, unit: '°' },
  keepStraightReferenceDeg: { min: 0, max: 180, unit: '°' },
  toleranceDeg: { min: 0, max: 90, unit: '°' },
  hysteresisDeg: { min: 0, max: 45, unit: '°' },
  startExcursionDeg: { min: 0, max: 180, unit: '°' },
  returnToleranceDeg: { min: 0, max: 90, unit: '°' },
  keepStraightToleranceDeg: { min: 0, max: 90, unit: '°' },
  maxSpeedDegPerSec: { min: 0, max: 720, unit: '°/s' },
  holdMs: { min: 0, max: 120_000, unit: ' ms' },
  repTargetCount: { min: 1, max: 200, integer: true },
};

/** Short range hint for an override field ("0–180°"), null for unknown keys. */
export function overrideHint(key: string): string | null {
  const bound = OVERRIDE_BOUNDS[key];
  if (!bound) return null;
  const range = `${bound.min}–${bound.max}${bound.unit ?? ''}`;
  return bound.integer ? `${range}, whole number` : range;
}

/** Per-item, per-field validation messages: item index → field name
 * ('sets', 'reps', 'hold_seconds', 'frequency_per_day',
 * 'exercise_template_id', or an override key) → message. */
export type ItemFieldErrors = Record<number, Record<string, string>>;

/** Validate + convert the form into `PlanItemIn[]`. `errors` is the flat
 * summary list; `fieldErrors` mirrors it per field for inline display. */
export function buildItemsPayload(items: PlanItemForm[]): {
  items?: PlanItemIn[];
  errors: string[];
  fieldErrors: ItemFieldErrors;
} {
  const errors: string[] = [];
  const fieldErrors: ItemFieldErrors = {};
  const parsed: PlanItemIn[] = [];

  items.forEach((item, index) => {
    const label = `Exercise ${index + 1}`;
    const fe: Record<string, string> = {};
    const fail = (field: string, message: string) => {
      fe[field] = message;
      errors.push(`${label}: ${message}`);
    };

    if (!item.exercise_template_id) {
      fail('exercise_template_id', 'choose an exercise template');
    }
    const sets = Number(item.sets);
    const reps = Number(item.reps);
    const hold = Number(item.hold_seconds);
    const freq = Number(item.frequency_per_day);
    if (!Number.isInteger(sets) || sets < 1 || sets > 50) {
      fail('sets', 'sets must be an integer 1–50');
    }
    if (!Number.isInteger(reps) || reps < 1 || reps > 200) {
      fail('reps', 'reps must be an integer 1–200');
    }
    if (!Number.isFinite(hold) || hold < 0 || hold > 600) {
      fail('hold_seconds', 'hold must be 0–600 seconds');
    }
    if (!Number.isInteger(freq) || freq < 1 || freq > 20) {
      fail('frequency_per_day', 'frequency must be an integer 1–20');
    }

    const overrides: Record<string, number> = {};
    for (const [key, raw] of Object.entries(item.overrides)) {
      if (raw.trim() === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        fail(key, `override "${key}" must be a number`);
        continue;
      }
      const bound = OVERRIDE_BOUNDS[key];
      if (
        bound &&
        (value < bound.min || value > bound.max || (bound.integer && !Number.isInteger(value)))
      ) {
        fail(
          key,
          `override "${key}" must be ${bound.integer ? 'an integer ' : ''}${bound.min}–${bound.max}`,
        );
        continue;
      }
      overrides[key] = value;
    }

    // Cross-field sanity: the angle floor must not exceed the ceiling.
    if (
      fe.minAngleDeg === undefined &&
      fe.maxAngleDeg === undefined &&
      overrides.minAngleDeg !== undefined &&
      overrides.maxAngleDeg !== undefined &&
      overrides.minAngleDeg > overrides.maxAngleDeg
    ) {
      fail('minAngleDeg', 'minAngleDeg must be ≤ maxAngleDeg');
    }

    if (Object.keys(fe).length > 0) {
      fieldErrors[index] = fe;
      return;
    }

    parsed.push({
      exercise_template_id: item.exercise_template_id,
      side: item.side,
      sets,
      reps,
      hold_seconds: hold,
      frequency_per_day: freq,
      parameter_overrides: overrides,
    });
  });

  if (parsed.length === 0 && errors.length === 0) {
    errors.push('Add at least one exercise to the plan');
  }
  return errors.length > 0 ? { errors, fieldErrors } : { items: parsed, errors: [], fieldErrors };
}

export function buildPlanUpdate(state: PlanFormState): {
  body?: PlanUpdate;
  errors: string[];
  fieldErrors: ItemFieldErrors;
} {
  const { items, errors, fieldErrors } = buildItemsPayload(state.items);
  if (!state.start_date) errors.push('Start date is required');
  if (errors.length > 0 || !items) return { errors, fieldErrors };

  return {
    body: {
      start_date: state.start_date,
      end_date: state.end_date || null,
      status: state.status,
      items,
    },
    errors: [],
    fieldErrors,
  };
}
