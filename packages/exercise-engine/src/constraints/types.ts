/**
 * Shared types for the Phase-1 constraint & fault engine (P1-T4/T5/T6).
 *
 * Type vocabulary (`Constraint`, `ExercisePhase`, `FaultSeverity`,
 * `FaultCategory`, `SignalSpec`) is imported from `@physiomirror/exercise-schema`
 * — never duplicated here (docs/SANCHALAN_PLAN.md, P1-T1).
 */

import type {
  Constraint,
  ExercisePhase,
  FaultCategory,
  FaultSeverity,
} from '@physiomirror/exercise-schema';
import type { CorrectedFrame } from '../geometry/frame.js';
import type { Signal } from '../signals/types.js';

/**
 * A constraint with schema defaults resolved — what the evaluator actually
 * runs against. `ConstraintInput` (authored) → `CompiledConstraint` (runtime).
 */
export interface CompiledConstraint extends Constraint {
  /** Phases where the constraint applies; null = every phase. */
  readonly phasesSet: ReadonlySet<ExercisePhase> | null;
  /** The compiled signal. */
  readonly signalFn: Signal;
}

/**
 * One violation episode of one constraint, emitted ONCE when the episode
 * closes (band re-entry by `exitMargin`, or session flush). Live fault state
 * for the UI is carried by {@link ActiveFault} on every tick.
 */
export interface FaultEvent {
  constraintId: string;
  severity: FaultSeverity;
  category: FaultCategory;
  /** Phase the machine was in when the breach began. */
  phase: ExercisePhase;
  /** When the signal first left the required band (before `dwellMs`). */
  onsetTs: number;
  /** When the signal re-entered the band by `exitMargin`; null while open. */
  endTs: number | null;
  /** Largest distance outside the breached bound observed in the episode. */
  peakDeviation: number;
}

/** A constraint currently in its violated state. Drives cues + hold blocking. */
export interface ActiveFault {
  constraintId: string;
  severity: FaultSeverity;
  category: FaultCategory;
  cueKey: string;
  highlightLandmarks: readonly number[];
  onsetTs: number;
  /** Current distance outside the breached bound. */
  deviation: number;
  peakDeviation: number;
  /** True while the deviation is shrinking — the patient is self-correcting. */
  improving: boolean;
  blocksHold: boolean;
  invalidatesRep: boolean;
}

/**
 * The single cue the patient should see/hear right now (P1-T5). The engine
 * emits decisions only — rendering and speech live in the app layer.
 */
export interface CueDecision {
  cueKey: string;
  highlightLandmarks: readonly number[];
  severity: FaultSeverity;
  /** Originating constraint, for overlay/debugging. */
  constraintId: string;
}

/**
 * Emitted once per rep when the arbiter has already issued
 * `maxCorrectionsPerRep` cues — the app should pause the session and show the
 * exercise demo instead of a fourth cue.
 */
export interface EscalationDecision {
  kind: 'pause_session';
  reason: 'max_corrections_per_rep';
  showDemo: true;
}

/** Output of the arbiter for one frame. */
export interface ArbiterResult {
  /** The cue to display now; null = silence (silence beats a wrong cue). */
  cue: CueDecision | null;
  /** True on the frame the displayed cue changes (voice trigger edge). */
  cueChanged: boolean;
  /** Set on the frame escalation fires; null otherwise. */
  escalation: EscalationDecision | null;
}

/** Timing/ROM facts the phase machine hands the scorer at rep completion. */
export interface RepAttempt {
  startMs: number;
  endMs: number;
  /** Most extreme primary-signal value reached, in signal units. */
  peakValue: number;
  /** Hold time actually accumulated (clean time only — P1-T3). */
  holdAchievedMs: number;
  /** Time from attempt start to hold-zone entry. */
  liftMs: number;
  /** Time from hold satisfied to return to rest. */
  lowerMs: number;
  /** De-duplicated rule/constraint codes observed during the attempt. */
  violationCodes: string[];
}

/** Per-rep score (P1-T6). Emitted for every completed rep cycle. */
export interface RepScore {
  /** 1-based index of the rep cycle (counted and uncounted alike). */
  repIndex: number;
  /** False when an `invalidatesRep` constraint faulted during the rep. */
  counted: boolean;
  peakValue: number;
  holdAchievedMs: number;
  tempo: { liftMs: number; lowerMs: number };
  faultCount: number;
  /** 0–100: 100 minus severity-weighted fault seconds. */
  quality: number;
  /** Fault episodes overlapping the rep window. */
  faults: FaultEvent[];
}

/** Signal-evaluation context for one processed frame. */
export interface SignalContext {
  frame: CorrectedFrame;
  /** Preceding processed frames, oldest → newest (excludes `frame`). */
  history: readonly CorrectedFrame[];
}
