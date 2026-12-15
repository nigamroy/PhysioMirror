/**
 * Forward-looking Phase-1 schemas from docs/SANCHALAN_PLAN.md: SignalSpec,
 * Constraint, FaultSeverity, and the rep phase machine vocabulary
 * (SETUP→LIFT→HOLD→LOWER→REST).
 *
 * These describe the constraint/fault engine that lands beside repMachine in
 * P1 — defined here first so the engine, API, and dashboard authoring UI share
 * one validated vocabulary.
 */

import { z } from 'zod';
import { ExerciseDefinitionSchema, LandmarkIndexSchema, SeveritySchema } from './definition.js';

/** Severity of a constraint violation fault — same levels as `Severity`. */
export const FaultSeveritySchema = SeveritySchema;
export type FaultSeverity = z.infer<typeof FaultSeveritySchema>;

/**
 * Fault category — the cue arbiter's ranking axis (P1-T5):
 * safety 100 > compensation 80 > form 60 > rom 40 > tempo 20. Orthogonal to
 * `severity` (info/warning/critical), which drives alerting intensity.
 */
export const FAULT_CATEGORIES = ['safety', 'compensation', 'form', 'rom', 'tempo'] as const;
export const FaultCategorySchema = z.enum(FAULT_CATEGORIES);
export type FaultCategory = z.infer<typeof FaultCategorySchema>;

/**
 * Phases of the P1-T3 rep phase machine. `'guided'` is the fixed tick phase
 * of guided/timer-only definitions (P4) — no rep machine runs inside it.
 */
export const EXERCISE_PHASES = ['setup', 'lift', 'hold', 'lower', 'rest', 'guided'] as const;
export const ExercisePhaseSchema = z.enum(EXERCISE_PHASES);
export type ExercisePhase = z.infer<typeof ExercisePhaseSchema>;

/** A pair of landmark indices describing a torso-normalized distance. */
export const LandmarkPairSchema = z.object({
  a: LandmarkIndexSchema,
  b: LandmarkIndexSchema,
});
export type LandmarkPair = z.infer<typeof LandmarkPairSchema>;

/**
 * A signal the constraint evaluator reads each frame (P0-T3 primitives return
 * `{ value } | { unavailable: reason }` — this spec only describes which
 * signal to compute):
 * - `angle`: interior joint angle in degrees at `vertex`.
 * - `distance`: distance between two landmarks, normalized by torso length.
 * - `deltaX` / `deltaY`: signed a→b offset on one axis, normalized by torso
 *   length (`deltaY` positive = `b` higher than `a`; y grows downward).
 * - `visibility`: detector confidence of one landmark in [0, 1].
 * - `ratio`: ratio of two torso-normalized distances (e.g. shoulder ER).
 */
export const SignalSpecSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('angle'),
    a: LandmarkIndexSchema,
    vertex: LandmarkIndexSchema,
    b: LandmarkIndexSchema,
  }),
  z.object({
    kind: z.literal('distance'),
    a: LandmarkIndexSchema,
    b: LandmarkIndexSchema,
  }),
  z.object({
    kind: z.literal('deltaX'),
    a: LandmarkIndexSchema,
    b: LandmarkIndexSchema,
  }),
  z.object({
    kind: z.literal('deltaY'),
    a: LandmarkIndexSchema,
    b: LandmarkIndexSchema,
  }),
  z.object({
    kind: z.literal('visibility'),
    landmark: LandmarkIndexSchema,
  }),
  z.object({
    kind: z.literal('ratio'),
    numerator: LandmarkPairSchema,
    denominator: LandmarkPairSchema,
  }),
]);
export type SignalSpec = z.infer<typeof SignalSpecSchema>;

/** Required band for a signal value; at least one bound must be given. */
export const RequireBandSchema = z
  .object({
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .refine((band) => band.min !== undefined || band.max !== undefined, {
    message: 'require band must set min, max, or both',
  })
  .refine((band) => band.min === undefined || band.max === undefined || band.min <= band.max, {
    message: 'require.min must be <= require.max',
  });
export type RequireBand = z.infer<typeof RequireBandSchema>;

/**
 * One clinician-authored constraint on a signal (P1-T4). Violating it emits a
 * `FaultEvent` at `severity`; `blocksHold` pauses hold-timer accumulation and
 * `invalidatesRep` leaves the rep uncounted but logged.
 */
export const ConstraintSchema = z.object({
  id: z.string().min(1),
  signal: SignalSpecSchema,
  /** Phases where the constraint applies; omit to apply in every phase. */
  phases: z.array(ExercisePhaseSchema).min(1).optional(),
  require: RequireBandSchema,
  /** Milliseconds outside the band before the constraint fires. Default 0. */
  dwellMs: z.number().min(0).default(0),
  /** Hysteresis margin for exiting the violated state. Default 0. */
  exitMargin: z.number().min(0).default(0),
  severity: FaultSeveritySchema,
  /** Arbiter rank category; default 'form'. See {@link FaultCategorySchema}. */
  category: FaultCategorySchema.default('form'),
  blocksHold: z.boolean().default(false),
  invalidatesRep: z.boolean().default(false),
  /** i18n key for the coaching cue shown/spoken on violation. */
  cueKey: z.string().min(1),
  /** Landmarks emphasized on the skeleton overlay while violated. */
  highlightLandmarks: z.array(LandmarkIndexSchema).optional(),
});
export type Constraint = z.infer<typeof ConstraintSchema>;
/** Authoring shape: all schema-defaulted fields are optional on input. */
export type ConstraintInput = z.input<typeof ConstraintSchema>;

/**
 * Definition schema extended with the Phase-1 constraint pipeline fields the
 * engine's `ExerciseDefinition` carries (`constraints`, `primarySignal`,
 * `increasing`). Kept here rather than in `definition.ts` to avoid a
 * definition ↔ constraint module cycle.
 */
export const ConstrainedExerciseDefinitionSchema = ExerciseDefinitionSchema.extend({
  constraints: z.array(ConstraintSchema).optional(),
  primarySignal: SignalSpecSchema.optional(),
  increasing: z.boolean().optional(),
});
export type ConstrainedExerciseDefinition = z.infer<typeof ConstrainedExerciseDefinitionSchema>;
