/**
 * Core type surface for @physiomirror/exercise-engine.
 *
 * Everything in this package is pure TypeScript: no React Native, no DOM, no
 * Node APIs. Pose data arrives as plain {@link PoseFrame} objects produced by
 * a {@link PoseSource}; every layer above the source is source-agnostic.
 */

import type { ConstraintInput, SignalSpec } from '@physiomirror/exercise-schema';
import type { FaultEvent, RepScore } from './constraints/types.js';

/** A single BlazePose landmark in normalized image coordinates. */
export interface Landmark {
  /** Horizontal position, normalized to [0, 1] across the image width. */
  x: number;
  /** Vertical position, normalized to [0, 1] down the image height. */
  y: number;
  /** Depth relative to the hips origin; same approximate scale as x/y. */
  z: number;
  /** Detector confidence in [0, 1]. */
  visibility: number;
}

/** Number of landmarks in a MediaPipe BlazePose frame. */
export const BLAZEPOSE_LANDMARK_COUNT = 33;

/**
 * Fixed-length tuple of the 33 BlazePose landmarks, indexed by
 * {@link BLAZEPOSE} constants.
 */
export type PoseLandmarks = [
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
  Landmark,
];

/** One pose-estimation result for a single video frame. */
export interface PoseFrame {
  /** All 33 BlazePose landmarks, indexed by {@link BLAZEPOSE}. */
  landmarks: PoseLandmarks;
  /** Capture time in milliseconds (any monotonic epoch). */
  timestampMs: number;
  /**
   * Pixel size of the image the landmarks were normalized against, in the
   * orientation the detector consumed it (i.e. post-rotation). Sources that
   * know the camera geometry should stamp it so `correctFrame` can repair
   * the x/y aspect distortion; absent means square pixels (aspect 1), which
   * is correct for synthetic fixtures.
   */
  imageSize?: { readonly width: number; readonly height: number };
}

/**
 * MediaPipe BlazePose landmark indices (33-keypoint topology).
 *
 * Only the indices the engine actually reasons about are named here, but the
 * numbering follows the full BlazePose layout so raw frames can be passed
 * through unchanged.
 */
export const BLAZEPOSE = {
  NOSE: 0,
  LEFT_EYE_INNER: 1,
  LEFT_EYE: 2,
  LEFT_EYE_OUTER: 3,
  RIGHT_EYE_INNER: 4,
  RIGHT_EYE: 5,
  RIGHT_EYE_OUTER: 6,
  LEFT_EAR: 7,
  RIGHT_EAR: 8,
  MOUTH_LEFT: 9,
  MOUTH_RIGHT: 10,
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_PINKY: 17,
  RIGHT_PINKY: 18,
  LEFT_INDEX: 19,
  RIGHT_INDEX: 20,
  LEFT_THUMB: 21,
  RIGHT_THUMB: 22,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_HEEL: 29,
  RIGHT_HEEL: 30,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

/** Category of a piece of coaching feedback. */
export type FeedbackType = 'safety' | 'form' | 'progress' | 'encouragement';

/** Severity drives whether the app shows, speaks, or interrupts for an event. */
export type FeedbackSeverity = 'info' | 'warning' | 'critical';

/**
 * A single piece of feedback emitted while a patient exercises.
 * `messageKey` is an i18n key; the app layer resolves it to English/Hindi/
 * Marathi text — the engine never produces user-facing strings.
 */
export interface FeedbackEvent {
  type: FeedbackType;
  /** Stable machine-readable code, e.g. 'KNEE_VALGUS' or 'ROM_LIMIT'. */
  code: string;
  severity: FeedbackSeverity;
  /** i18n key resolved by the presentation layer. */
  messageKey: string;
}

/** States of the per-rep finite state machine. */
export const REP_STATES = [
  'idle',
  'moving_to_target',
  'holding',
  'returning',
  'rep_complete',
] as const;

export type RepState = (typeof REP_STATES)[number];

/** Which side(s) of the body an exercise targets. */
export type BodySide = 'left' | 'right' | 'both';

/** Camera orientation the exercise was designed to be viewed from. */
export type CameraView = 'side' | 'front';

/** A joint angle defined by three landmark indices (angle measured at `vertex`). */
export interface AngleSpec {
  /** Landmark index of the joint, e.g. BLAZEPOSE.LEFT_KNEE. */
  vertex: number;
  /** Landmark index on one side of the joint, e.g. BLAZEPOSE.LEFT_HIP. */
  a: number;
  /** Landmark index on the other side, e.g. BLAZEPOSE.LEFT_ANKLE. */
  b: number;
}

/**
 * Clinician-set rule thresholds for an exercise. Well-known keys are declared;
 * the index signature leaves room for per-exercise parameters in Phase 1.
 *
 * Naming maps to the spec vocabulary as follows: `minAngleDeg` ↔ `angle_min`,
 * `maxAngleDeg` ↔ `angle_max`, `holdMs` ↔ `hold_seconds`, `keepStraight*` ↔
 * `keep_straight`, `maxSpeedDegPerSec` ↔ `max_speed_deg_per_sec`.
 */
export interface ExerciseRules {
  /** Primary-angle target for one full rep, in degrees. */
  targetAngleDeg?: number;
  /** Acceptable deviation from {@link targetAngleDeg}, in degrees. */
  toleranceDeg?: number;
  /**
   * Safety floor for the primary angle, in degrees (`angle_min`). For
   * depth-limited exercises (e.g. mini squat) this is the limit that must NOT
   * be crossed — a smaller angle means a deeper, unsafe position.
   */
  minAngleDeg?: number;
  /** Safety ceiling for the primary angle, in degrees (`angle_max`). */
  maxAngleDeg?: number;
  /** Required hold time at target, in milliseconds (`hold_seconds`). */
  holdMs?: number;
  /** Reps the clinician prescribed for one set. */
  repTargetCount?: number;
  /**
   * Primary angle at the rest/start position, in degrees. Drives rep-start and
   * rep-completion detection; when absent the machine self-calibrates a
   * baseline from the first frames seen in `idle`.
   */
  restAngleDeg?: number;
  /**
   * Hysteresis deadband around the target-zone boundary, in degrees. The zone
   * is entered at `target ± (toleranceDeg − hysteresisDeg)` and exited at
   * `target ± (toleranceDeg + hysteresisDeg)`, so jitter at the boundary can
   * neither qualify a rep early nor un-qualify it.
   */
  hysteresisDeg?: number;
  /**
   * How far from rest (toward target) the primary angle must travel before a
   * rep attempt begins, in degrees. Default 15.
   */
  startExcursionDeg?: number;
  /**
   * How close to rest the primary angle must return to finish (or abort) a
   * rep, in degrees. Kept smaller than {@link startExcursionDeg} so the rest
   * boundary itself is hysteretic. Default 10.
   */
  returnToleranceDeg?: number;
  /** Angular speed limit on the primary angle (`max_speed_deg_per_sec`). */
  maxSpeedDegPerSec?: number;
  /**
   * `keep_straight`: allowed deviation of {@link ExerciseDefinition.secondaryAngle}
   * from {@link keepStraightReferenceDeg}, in degrees.
   */
  keepStraightToleranceDeg?: number;
  /**
   * `keep_straight` reference angle in degrees; defaults to 180 (fully
   * straight). Set a lower reference to hold a secondary joint at a fixed
   * posture (e.g. ~90° hip angle while seated).
   */
  keepStraightReferenceDeg?: number;
  [key: string]: number | undefined;
}

/**
 * Per-exercise One Euro filter tuning (P0-T4). Any omitted field falls
 * back to the {@link OneEuroFilter} defaults. See
 * `ExerciseDefinition.smoothing` for how a definition carries it.
 */
export interface SmoothingParams {
  /** Minimum cutoff frequency in Hz — jitter suppression while still. */
  minCutoff?: number;
  /** Speed coefficient — higher = less lag during fast motion. */
  beta?: number;
  /** Cutoff in Hz for the derivative estimate. */
  dCutoff?: number;
}

/**
 * Static definition of a prescribed exercise. Ships as data (see
 * `src/exercises/`); the engine executes it, never hardcodes it.
 */
export interface ExerciseDefinition {
  /** Stable identifier, e.g. 'knee-flexion-side'. */
  id: string;
  /** i18n key for the display name. */
  displayNameKey: string;
  side: BodySide;
  /** Camera view the rules were tuned for. */
  cameraView: CameraView;
  /** Landmark indices that must be visible before counting reps. */
  requiredLandmarks: number[];
  /** The angle the rep state machine tracks. */
  primaryAngle: AngleSpec;
  /**
   * Optional secondary joint watched by the `keep_straight` rule (e.g. the
   * knee during a straight leg raise, or the hip during a heel slide).
   */
  secondaryAngle?: AngleSpec;
  rules: ExerciseRules;
  /** Per-exercise free-form parameters (tempo, sets, ROM targets). Phase 1. */
  parameters: Record<string, number | string | boolean>;
  /**
   * Optional per-exercise One Euro smoothing params. Omit to use the
   * filter defaults; `SessionOptions.smootherOptions` overrides this.
   */
  smoothing?: SmoothingParams;
  /**
   * Phase-1 constraint set (schema vocabulary, imported from
   * `@physiomirror/exercise-schema`). When non-empty, the session drives reps
   * through the constraint pipeline (phase machine + constraint evaluator +
   * cue arbiter + rep scorer) instead of {@link RepStateMachine}; when absent
   * the legacy rules/rep-machine path runs unchanged.
   */
  constraints?: ConstraintInput[];
  /**
   * Signal driving the phase machine (P1-T3). Defaults to
   * {@link primaryAngle} evaluated as an `angle` signal. The `rules` band
   * (`restAngleDeg`, `targetAngleDeg`, `toleranceDeg`, `holdMs`, …) is
   * interpreted in this signal's units.
   */
  primarySignal?: SignalSpec;
  /**
   * Phase-machine direction override: `false` when the primary signal
   * descends toward the target (e.g. wall squat). Omit to infer the
   * direction from `restAngleDeg` vs `targetAngleDeg`.
   */
  increasing?: boolean;
  /**
   * Guided/timer-only mode (P4): isometric exercises a camera cannot score.
   * When true the session installs no phase machine or constraint evaluator
   * and never claims reps — ticks carry `phase: 'guided'` and the app drives
   * work/rest intervals off {@link guidedWorkSec}/{@link guidedRestSec}.
   * `rules.repTargetCount` is the interval target per set; `parameters.sets`
   * the set count.
   */
  guided?: boolean;
  /** Work/hold interval in seconds for guided exercises. */
  guidedWorkSec?: number;
  /** Rest interval in seconds for guided exercises. */
  guidedRestSec?: number;
  /**
   * Set count for guided exercises when the plan doesn't prescribe one.
   * `parameters.sets` remains the shared set-count field — use one, not both.
   */
  guidedSets?: number;
  /** Instructional i18n cue keys for the guided timer UI. */
  cues?: string[];
  /**
   * Minimum per-device tracking confidence (P2 noise-floor measurement)
   * required to camera-score this exercise, in [0, 1]. Placeholder values
   * pending P2 data; guided exercises omit it — the camera never scores them.
   */
  trackingConfidence?: number;
  /**
   * Clinical-only gate (D6): clinical-only exercises require clinician
   * supervision — self-serve wellness users (`self_user`) cannot see them.
   * Omitted means clinical (`true` by default); only an explicit `false`
   * marks a definition wellness-safe.
   */
  clinicalOnly?: boolean;
  /**
   * Safety gate: a definition may only ship if a clinician reviewed it.
   * Typed as the literal `true` so it cannot be accidentally disabled.
   */
  requiresClinicianReview: true;
}

/** Result of one completed rep, emitted by {@link RepStateMachine}. */
export interface RepResult {
  /** 1-based index of the rep within the session. */
  repIndex: number;
  /** Timestamp (ms) when the rep attempt began. */
  startMs: number;
  /** Timestamp (ms) when the rep completed. */
  endMs: number;
  /** Most extreme primary angle reached, in degrees (in target direction). */
  peakAngleDeg: number;
  /** False when any safety/form violation code fired during the rep. */
  valid: boolean;
  /** De-duplicated violation codes observed during the rep. */
  violationCodes: string[];
}

/** Roll-up of one completed (or aborted) exercise session. */
export interface SessionSummary {
  exerciseId: string;
  startedAtMs: number;
  endedAtMs: number;
  completedReps: number;
  targetReps: number;
  /** Best (most extreme toward target) primary angle seen, or null. */
  peakAngleDeg: number | null;
  /** Maximum range of motion reached; same measurement as peakAngleDeg. */
  maxRomDeg: number | null;
  /** One entry per completed rep, in order. */
  repResults: RepResult[];
  /** Total time spent inside the prescribed target zone, in ms. */
  timeInValidRangeMs: number;
  /** Count of safety/form events emitted during the session, keyed by code. */
  formViolationCounts: Record<string, number>;
  /** All feedback events emitted during the session, in order. */
  events: FeedbackEvent[];
  /**
   * P1-T4: closed constraint-fault episodes (constraint path only; empty
   * for definitions without constraints).
   */
  faults?: FaultEvent[];
  /**
   * P1-T6: one score per completed rep cycle, including reps left uncounted
   * by `invalidatesRep` constraints (`counted: false` — uncounted but still
   * logged). Empty for definitions without constraints.
   */
  repScores?: RepScore[];
  /** P6-T5: count of tracking-suspension episodes (lost or view_mismatch). */
  trackingLostCount?: number;
  /** P6-T5: total ms spent in a suspended tracking state. */
  trackingLostMs?: number;
  /** P6-T5: suspended share of session duration, 0–100 (one decimal). */
  trackingDropoutPct?: number;
  /** True if the session ended early (safety stop, patient quit, timeout). */
  aborted: boolean;
}

/**
 * Abstraction over where pose frames come from: live on-device camera
 * inference, or a JSON fixture replay for tests. Implemented by the app
 * layer — the engine only consumes {@link PoseFrame}s.
 */
export interface PoseSource {
  /** Begin producing frames. Resolves when the source is ready. */
  start(): Promise<void> | void;
  /** Stop producing frames and release resources. */
  stop(): void;
  /**
   * Subscribe to frames. Returns an unsubscribe function.
   * Frames arrive in capture order with monotonically increasing timestamps.
   */
  onFrame(callback: (frame: PoseFrame) => void): () => void;
}
