/**
 * Zod schemas mirroring the exercise-engine's current type surface
 * (`packages/exercise-engine/src/types.ts`): ExerciseDefinition, ExerciseRules,
 * AngleSpec, and the shared severity enum.
 *
 * These are the load/startup-time validators — definitions ship as data and a
 * malformed one must fail loudly here, never mid-session.
 */

import { z } from 'zod';

/** Number of landmarks in a MediaPipe BlazePose frame. */
export const BLAZEPOSE_LANDMARK_COUNT = 33;

/** A valid BlazePose landmark index: integer in [0, 32]. */
export const LandmarkIndexSchema = z
  .number()
  .int()
  .min(0)
  .max(BLAZEPOSE_LANDMARK_COUNT - 1);
export type LandmarkIndex = z.infer<typeof LandmarkIndexSchema>;

/** Severity levels — mirrors `FeedbackSeverity` in the engine. */
export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export const SeveritySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof SeveritySchema>;

/** Which side(s) of the body an exercise targets. */
export const BodySideSchema = z.enum(['left', 'right', 'both']);
export type BodySide = z.infer<typeof BodySideSchema>;

/** Camera orientation the exercise was designed to be viewed from. */
export const CameraViewSchema = z.enum(['side', 'front']);
export type CameraView = z.infer<typeof CameraViewSchema>;

/** A joint angle defined by three landmark indices (measured at `vertex`). */
export const AngleSpecSchema = z.object({
  vertex: LandmarkIndexSchema,
  a: LandmarkIndexSchema,
  b: LandmarkIndexSchema,
});
export type AngleSpec = z.infer<typeof AngleSpecSchema>;

/** Per-exercise One Euro filter tuning — mirrors the engine's `SmoothingParams`. */
export const SmoothingParamsSchema = z.object({
  /** Minimum cutoff frequency in Hz — jitter suppression while still. */
  minCutoff: z.number().positive().optional(),
  /** Speed coefficient — higher = less lag during fast motion. */
  beta: z.number().min(0).optional(),
  /** Cutoff in Hz for the derivative estimate. */
  dCutoff: z.number().positive().optional(),
});
export type SmoothingParams = z.infer<typeof SmoothingParamsSchema>;

/**
 * Clinician-set rule thresholds. Well-known keys are validated; unknown keys
 * must still be numbers, matching the engine's `ExerciseRules` index signature.
 */
export const ExerciseRulesSchema = z
  .object({
    targetAngleDeg: z.number().optional(),
    toleranceDeg: z.number().min(0).optional(),
    minAngleDeg: z.number().optional(),
    maxAngleDeg: z.number().optional(),
    holdMs: z.number().min(0).optional(),
    repTargetCount: z.number().int().min(1).optional(),
    restAngleDeg: z.number().optional(),
    hysteresisDeg: z.number().min(0).optional(),
    startExcursionDeg: z.number().min(0).optional(),
    returnToleranceDeg: z.number().min(0).optional(),
    maxSpeedDegPerSec: z.number().min(0).optional(),
    keepStraightToleranceDeg: z.number().min(0).optional(),
    keepStraightReferenceDeg: z.number().optional(),
  })
  .catchall(z.number());
export type ExerciseRules = z.infer<typeof ExerciseRulesSchema>;

/** Static definition of a prescribed exercise — mirrors the engine's type. */
export const ExerciseDefinitionSchema = z.object({
  id: z.string().min(1),
  displayNameKey: z.string().min(1),
  side: BodySideSchema,
  cameraView: CameraViewSchema,
  requiredLandmarks: z.array(LandmarkIndexSchema).min(1),
  primaryAngle: AngleSpecSchema,
  secondaryAngle: AngleSpecSchema.optional(),
  rules: ExerciseRulesSchema,
  parameters: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])),
  /** Optional per-exercise One Euro tuning; omitted keys use filter defaults. */
  smoothing: SmoothingParamsSchema.optional(),
  /**
   * Guided/timer-only mode (P4): isometric exercises a camera cannot score.
   * The session runs no phase machine, constraints, or rep claims — the app
   * drives work/rest intervals off {@link guidedWorkSec}/{@link guidedRestSec};
   * `rules.repTargetCount` is the interval target per set.
   */
  guided: z.boolean().optional(),
  /** Work/hold interval in seconds for guided exercises. */
  guidedWorkSec: z.number().positive().optional(),
  /** Rest interval in seconds for guided exercises. */
  guidedRestSec: z.number().min(0).optional(),
  /**
   * Set count for guided exercises when the plan doesn't prescribe one.
   * `parameters.sets` remains the shared set-count field — use one, not both.
   */
  guidedSets: z.number().int().min(1).optional(),
  /** Instructional i18n cue keys for the guided timer UI. */
  cues: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Minimum per-device tracking confidence (P2 noise-floor measurement)
   * required to camera-score this exercise, in [0, 1]. Placeholder values
   * pending P2 data; guided exercises omit it — the camera never scores them.
   */
  trackingConfidence: z.number().min(0).max(1).optional(),
  /**
   * Clinical-only gate (D6): clinical-only exercises require clinician
   * supervision — self-serve wellness users (`self_user`) cannot see them.
   * Omitted means clinical (`true` by default); only an explicit `false`
   * marks a definition wellness-safe.
   */
  clinicalOnly: z.boolean().optional(),
  requiresClinicianReview: z.literal(true),
});
export type ExerciseDefinition = z.infer<typeof ExerciseDefinitionSchema>;
