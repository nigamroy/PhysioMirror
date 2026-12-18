/**
 * Session orchestration: wires the tracking gate → aspect correction →
 * smoothing → rep evaluation into one per-frame pipeline, and accumulates
 * the {@link SessionSummary} the app uploads at the end.
 *
 * Frame flow in {@link ExerciseSession.handleFrame}:
 * 1. Aspect-ratio correction ({@link correctFrame}) — all downstream math
 *    runs on {@link CorrectedFrame}s so angles are true angles.
 * 2. {@link TrackingGate} (P1-T2): dropout grace (hold last good frame),
 *    `TRACKING_LOST` suspension, and front/side view-mismatch. Suspended
 *    frames freeze the phase machine, hold timer, rep counting, and
 *    constraint evaluation.
 * 3. One Euro smoothing of all landmark coordinates.
 * 4a. **Legacy path** (definition carries no `constraints`):
 *    {@link RuleEngine} → {@link RepStateMachine}, unchanged.
 * 4b. **Constraint path** (P1-T3..T6): {@link ConstraintEvaluator} →
 *    {@link ExercisePhaseMachine} → {@link CueArbiter} → rep scorer.
 *    {@link RuleEngine} still runs for safety/form telemetry and its codes
 *    still mark the rep invalid — constraints add the structured fault /
 *    cue / phase / score surface alongside it.
 * 5. Accumulators: time-in-target-zone, max ROM, violation counts.
 */

import type { ExercisePhase } from '@physiomirror/exercise-schema';
import { CueArbiter, type ArbiterOptions } from './constraints/cueArbiter.js';
import { ConstraintEvaluator } from './constraints/evaluator.js';
import { ExercisePhaseMachine } from './constraints/phaseMachine.js';
import { scoreRep } from './constraints/repScorer.js';
import type {
  ActiveFault,
  CueDecision,
  EscalationDecision,
  FaultEvent,
  RepScore,
} from './constraints/types.js';
import { jointAngle } from './geometry/index.js';
import {
  correctFrame,
  resolveFrameGeometry,
  type CorrectedFrame,
  type FrameGeometry,
} from './geometry/frame.js';
import { TrackingGate, type GateOptions, type TrackingState } from './gating/trackingGate.js';
import { RepStateMachine } from './repMachine.js';
import { RuleEngine } from './rules.js';
import { LandmarkSmoother, type LandmarkSmootherOptions } from './smoothing.js';
import type {
  ExerciseDefinition,
  ExerciseRules,
  FeedbackEvent,
  PoseFrame,
  RepResult,
  RepState,
  SessionSummary,
} from './types.js';

/** Knobs a session accepts at construction time. */
export interface SessionOptions {
  /** Rep goal for progress feedback; defaults to rules.repTargetCount. */
  targetReps?: number;
  /** Clock injection for tests; defaults to Date.now. */
  nowMs?: () => number;
  /**
   * Clinician plan overrides, merged over `definition.rules`. This is how a
   * per-patient prescription (e.g. lower target ROM) is applied without
   * mutating the shipped definition.
   */
  ruleOverrides?: Partial<ExerciseRules>;
  /** One Euro tuning; overrides `definition.smoothing`; defaults to the filter's own. */
  smootherOptions?: LandmarkSmootherOptions;
  /** Visibility gate threshold; defaults to 0.6. */
  visibilityThreshold?: number;
  /**
   * Fallback aspect geometry for frames that don't carry
   * {@link PoseFrame.imageSize}. Defaults to square pixels (aspect 1) —
   * correct for synthetic fixtures. Live sources must stamp `imageSize`
   * (or pass this) or angles will be computed on distorted coordinates.
   */
  frameGeometry?: FrameGeometry;
  /** Tracking-gate tuning (dropout grace, view-mismatch thresholds). */
  gating?: GateOptions;
  /** Cue-arbiter tuning (cooldowns, corrections-per-rep). */
  arbiter?: ArbiterOptions;
}

/** Measured angles exposed per frame for app rendering. */
export interface SessionAngles {
  primaryDeg: number | null;
  secondaryDeg: number | null;
}

/** Per-frame result handed back to the app for rendering + speech. */
export interface SessionTick {
  state: RepState;
  repCount: number;
  /** Feedback events raised by this frame, if any. */
  events: FeedbackEvent[];
  /** Alias of {@link SessionTick.events} (spec vocabulary). */
  feedback: FeedbackEvent[];
  /** True once the session's rep goal has been met. */
  goalReached: boolean;
  currentAngles: SessionAngles;
  /** P1-T2: gate status; scoring is live only in 'tracking'/'grace'. */
  tracking?: TrackingState;
  /** P1-T3: rep phase when the definition carries constraints. */
  phase?: ExercisePhase;
  /** P1-T5: the cue to display right now; null/absent = silence. */
  cue?: CueDecision | null;
  /** True on the frame the displayed cue changes (voice trigger edge). */
  cueChanged?: boolean;
  /** P1-T5: pause-session escalation when corrections are exhausted. */
  escalation?: EscalationDecision | null;
  /** P1-T4: fault episodes closed by this frame. */
  faults?: FaultEvent[];
  /** P1-T4: constraints currently violated (live overlay state). */
  activeFaults?: ActiveFault[];
  /** P1-T6: set on the frame a rep cycle completes. */
  repScore?: RepScore;
  /**
   * How far the movement has gone toward the prescribed target: 0 at the
   * plan's `restAngleDeg`, 1 at its `targetAngleDeg` (clamped), measured on
   * the same primary signal the rep machine uses. null when the signal or
   * the plan range is unavailable. Constraint path only.
   */
  targetProgress?: number | null;
}

/**
 * Normalized progress of `value` from `rest` (0) to `target` (1), clamped —
 * either direction (a target below rest, e.g. a closing joint, works too).
 */
export function progressToward(
  value: number | null,
  rest: number | undefined,
  target: number | undefined,
): number | null {
  if (value === null || rest === undefined || target === undefined || target === rest) {
    return null;
  }
  return Math.min(1, Math.max(0, (value - rest) / (target - rest)));
}

/**
 * Upper bound on the frame gap counted toward `timeInValidRangeMs`, so a
 * tracking dropout doesn't fabricate in-range time.
 */
const MAX_FRAME_GAP_MS = 500;

/** History depth kept for time-aware signals (~6 s at 30 fps). */
const SIGNAL_HISTORY_FRAMES = 180;

/** Map the constraint-path phase onto the legacy {@link RepState} union. */
function phaseToRepState(phase: ExercisePhase, repJustCompleted: boolean): RepState {
  if (repJustCompleted) {
    return 'rep_complete';
  }
  switch (phase) {
    case 'lift':
      return 'moving_to_target';
    case 'hold':
      return 'holding';
    case 'lower':
      return 'returning';
    default:
      return 'idle';
  }
}

export class ExerciseSession {
  /** Definition with `options.ruleOverrides` merged into `rules`. */
  readonly resolvedDefinition: ExerciseDefinition;

  private readonly machine: RepStateMachine;
  private readonly ruleEngine: RuleEngine;
  private readonly smoother: LandmarkSmoother;
  private readonly gate: TrackingGate;
  private readonly nowMs: () => number;
  private readonly targetReps: number;
  private readonly frameGeometry: FrameGeometry | undefined;

  /** Constraint-path components — non-null iff the definition has constraints. */
  private readonly constraintEval: ConstraintEvaluator | null;
  private readonly phaseMachine: ExercisePhaseMachine | null;
  private readonly arbiter: CueArbiter | null;

  private startedAtMs: number | null = null;
  private endedAtMs: number | null = null;
  private summary: SessionSummary | null = null;

  private readonly allEvents: FeedbackEvent[] = [];
  private readonly repResults: RepResult[] = [];
  private readonly violationCounts: Record<string, number> = {};
  private timeInValidRangeMs = 0;
  private prevProcessedTs: number | null = null;
  private maxRomDeg: number | null = null;
  private lastProcessedFrameTs: number | null = null;

  /** Tracking-quality accumulators — suspension episodes (lost/view_mismatch). */
  private suspendedSinceTs: number | null = null;
  private suspendedMs = 0;
  private suspendedEpisodes = 0;
  private lastSeenFrameTs: number | null = null;

  /** Constraint-path accumulators. */
  private readonly signalHistory: CorrectedFrame[] = [];
  private countedReps = 0;
  private readonly repScores: RepScore[] = [];
  private readonly allFaults: FaultEvent[] = [];
  private halfwayEncouraged = false;

  constructor(
    readonly definition: ExerciseDefinition,
    readonly options: SessionOptions = {},
  ) {
    this.resolvedDefinition = {
      ...definition,
      rules: { ...definition.rules, ...options.ruleOverrides },
    };
    this.machine = new RepStateMachine(this.resolvedDefinition);
    this.ruleEngine = new RuleEngine(this.resolvedDefinition);
    // Per-key precedence: session option > definition.smoothing > filter
    // defaults (undefined keys fall through to OneEuroFilter's defaults).
    this.smoother = new LandmarkSmoother({
      ...this.resolvedDefinition.smoothing,
      ...options.smootherOptions,
    });
    this.nowMs = options.nowMs ?? Date.now;
    this.targetReps = options.targetReps ?? this.resolvedDefinition.rules.repTargetCount ?? 0;
    this.frameGeometry = options.frameGeometry;
    this.gate = new TrackingGate(this.resolvedDefinition, {
      visibilityThreshold: options.visibilityThreshold,
      ...options.gating,
    });

    const constraints = this.resolvedDefinition.constraints;
    if (constraints !== undefined && constraints.length > 0) {
      this.constraintEval = new ConstraintEvaluator(constraints);
      this.phaseMachine = new ExercisePhaseMachine(this.resolvedDefinition);
      this.arbiter = new CueArbiter(options.arbiter);
    } else {
      this.constraintEval = null;
      this.phaseMachine = null;
      this.arbiter = null;
    }
  }

  get repCount(): number {
    return this.constraintEval !== null ? this.countedReps : this.machine.repCount;
  }

  get state(): RepState {
    if (this.constraintEval !== null && this.phaseMachine !== null) {
      return phaseToRepState(this.phaseMachine.currentPhase, false);
    }
    return this.machine.state;
  }

  /** Begin the session clock. Idempotent. */
  start(): void {
    if (this.startedAtMs === null) {
      this.startedAtMs = this.nowMs();
    }
  }

  /** True while a rep attempt is in flight (gates the view-mismatch check). */
  private repInFlight(): boolean {
    if (this.phaseMachine !== null) {
      const phase = this.phaseMachine.currentPhase;
      return phase !== 'setup' && phase !== 'rest';
    }
    return this.machine.state !== 'idle';
  }

  /** Run the full pipeline on one frame. */
  handleFrame(frame: PoseFrame): SessionTick {
    this.start();

    // Aspect-correct BEFORE any angle math — raw normalized coordinates are
    // anisotropic and would measure the wrong angle (see geometry/frame.ts).
    const corrected = correctFrame(frame, resolveFrameGeometry(frame, this.frameGeometry));
    const gate = this.gate.update(corrected, { inFlight: this.repInFlight() });

    // Tracking-quality bookkeeping: count/clock suspension episodes so the
    // summary can report dropout to the clinician dashboard (P6-T5).
    this.lastSeenFrameTs = frame.timestampMs;
    if (gate.frame === null) {
      if (this.suspendedSinceTs === null) {
        this.suspendedSinceTs = frame.timestampMs;
        this.suspendedEpisodes += 1;
      }
    } else if (this.suspendedSinceTs !== null) {
      this.suspendedMs += frame.timestampMs - this.suspendedSinceTs;
      this.suspendedSinceTs = null;
    }

    if (gate.frame === null) {
      // Suspended: tracking lost or wrong camera view — freeze the phase
      // machine, hold timer, rep counting, and constraint evaluation. A rep
      // interrupted at the moment tracking is lost can never have its hold
      // completion verified, so the attempt is aborted rather than resumed.
      if (this.phaseMachine !== null) {
        gate.events.push(...this.phaseMachine.abortAttempt());
      }
      return this.buildTick(
        gate.events,
        { primaryDeg: null, secondaryDeg: null },
        {
          tracking: gate.state,
        },
      );
    }

    if (gate.recovered) {
      // Resume on fresh data — the smoother must not blend across the gap.
      this.smoother.reset();
    }

    const smoothed = this.smoother.smooth(gate.frame);
    const tick =
      this.resolvedDefinition.guided === true
        ? this.guidedTick(smoothed, gate.events)
        : this.constraintEval !== null
          ? this.constraintTick(smoothed, gate.events, gate.recovered)
          : this.legacyTick(smoothed, gate.events);
    tick.tracking = gate.state;
    this.lastProcessedFrameTs = smoothed.timestampMs;
    return tick;
  }

  /**
   * Guided path (P4): timer-driven isometrics — the app owns the work/rest
   * clock and interval counting, so no rep machine, constraints, or rep
   * claims run here. Gate events (tracking loss, view mismatch) still flow
   * and angles are still measured for the overlay.
   */
  private guidedTick(smoothed: CorrectedFrame, gateEvents: FeedbackEvent[]): SessionTick {
    const tick = this.buildTick(gateEvents, this.measureAngles(smoothed), { state: 'idle' });
    tick.phase = 'guided';
    return tick;
  }

  /** Legacy path: rules + rep state machine (definitions without constraints). */
  private legacyTick(smoothed: CorrectedFrame, gateEvents: FeedbackEvent[]): SessionTick {
    const ruleEval = this.ruleEngine.evaluate(smoothed);
    const violationCodes = ruleEval.events.map((e) => e.code);
    const repTick = this.machine.update(smoothed, violationCodes);

    const angles = this.measureAngles(smoothed);
    this.accumulate(smoothed.timestampMs, angles.primaryDeg, ruleEval.events);

    const events = [...gateEvents, ...ruleEval.events, ...repTick.events];
    if (repTick.repResult !== undefined) {
      this.repResults.push(repTick.repResult);
    }
    // repTick.state may be 'rep_complete' even though the machine has
    // already re-parked in 'idle' — report the transition, not the parked
    // state.
    return this.buildTick(events, angles, { state: repTick.state });
  }

  /** Constraint path (P1): evaluator → phase machine → arbiter → scorer. */
  private constraintTick(
    smoothed: CorrectedFrame,
    gateEvents: FeedbackEvent[],
    resumed: boolean,
  ): SessionTick {
    const evaluator = this.constraintEval!;
    const machine = this.phaseMachine!;
    const arbiter = this.arbiter!;
    const now = smoothed.timestampMs;

    // Constraints evaluate against the phase the machine is CURRENTLY in —
    // a constraint applying to 'hold' starts watching on entry.
    const evaluation = evaluator.evaluate(smoothed, this.signalHistory, machine.currentPhase);

    // RuleEngine stays live for safety/form telemetry; its codes still mark
    // the rep invalid via the attempt record.
    const ruleEval = this.ruleEngine.evaluate(smoothed);
    const violationCodes = [
      ...ruleEval.events.map((e) => e.code),
      ...evaluation.active.map((f) => f.constraintId),
    ];

    const phaseTick = machine.update(smoothed, this.signalHistory, {
      holdBlocked: evaluation.holdBlocked,
      resumed,
      violationCodes,
    });

    const events: FeedbackEvent[] = [...gateEvents, ...ruleEval.events, ...phaseTick.events];
    let repScore: RepScore | undefined;
    if (phaseTick.repStarted === true || phaseTick.repAttempt !== undefined) {
      arbiter.onRepBoundary();
    }
    if (phaseTick.repAttempt !== undefined) {
      const attempt = phaseTick.repAttempt;
      const episodes = evaluator.episodesOverlapping(attempt.startMs, attempt.endMs);
      repScore = scoreRep(attempt, episodes, this.repScores.length + 1);
      this.repScores.push(repScore);
      if (repScore.counted) {
        this.countedReps += 1;
        this.repResults.push({
          repIndex: this.countedReps,
          startMs: attempt.startMs,
          endMs: attempt.endMs,
          peakAngleDeg: attempt.peakValue,
          valid: attempt.violationCodes.length === 0,
          violationCodes: attempt.violationCodes,
        });
        events.push(...this.repCountEvents());
      }
    }

    const arb = arbiter.update(now, evaluation.active);

    const angles = this.measureAngles(smoothed);
    this.accumulate(now, angles.primaryDeg, ruleEval.events);
    for (const fault of evaluation.faults) {
      this.allFaults.push(fault);
    }

    this.signalHistory.push(smoothed);
    if (this.signalHistory.length > SIGNAL_HISTORY_FRAMES) {
      this.signalHistory.shift();
    }

    const tick = this.buildTick(events, angles, {
      state: phaseToRepState(phaseTick.phase, phaseTick.repAttempt !== undefined),
    });
    tick.phase = phaseTick.phase;
    tick.cue = arb.cue;
    tick.cueChanged = arb.cueChanged;
    tick.escalation = arb.escalation;
    tick.faults = evaluation.faults;
    tick.activeFaults = evaluation.active;
    tick.repScore = repScore;
    tick.targetProgress = progressToward(
      phaseTick.signalValue,
      this.resolvedDefinition.rules.restAngleDeg,
      this.resolvedDefinition.rules.targetAngleDeg,
    );
    return tick;
  }

  /** Progress/encouragement events for a counted rep (repMachine parity). */
  private repCountEvents(): FeedbackEvent[] {
    const events: FeedbackEvent[] = [
      {
        type: 'progress',
        code: 'REP_COUNT',
        severity: 'info',
        messageKey: 'feedback.progress.rep_count',
      },
    ];
    if (this.targetReps > 0) {
      if (
        !this.halfwayEncouraged &&
        this.countedReps >= Math.ceil(this.targetReps / 2) &&
        this.countedReps < this.targetReps
      ) {
        this.halfwayEncouraged = true;
        events.push({
          type: 'encouragement',
          code: 'HALFWAY',
          severity: 'info',
          messageKey: 'feedback.encouragement.halfway',
        });
      }
      if (this.countedReps >= this.targetReps) {
        events.push({
          type: 'encouragement',
          code: 'GOAL_REACHED',
          severity: 'info',
          messageKey: 'feedback.encouragement.goal_reached',
        });
      }
    }
    return events;
  }

  /** End the session and produce its summary. Idempotent. */
  end(): SessionSummary {
    if (this.summary !== null) {
      return this.summary;
    }
    this.endedAtMs = this.nowMs();
    // Flush still-open fault episodes at the last observed frame so their
    // endTs reflects real data, not the wall clock.
    if (this.constraintEval !== null) {
      this.allFaults.push(
        ...this.constraintEval.flush(this.lastProcessedFrameTs ?? this.endedAtMs),
      );
    }
    // Close a suspension still open at session end at the last seen frame.
    if (this.suspendedSinceTs !== null) {
      this.suspendedMs += (this.lastSeenFrameTs ?? this.endedAtMs) - this.suspendedSinceTs;
      this.suspendedSinceTs = null;
    }
    const sessionMs = Math.max(0, this.endedAtMs - (this.startedAtMs ?? this.endedAtMs));
    this.summary = {
      exerciseId: this.resolvedDefinition.id,
      startedAtMs: this.startedAtMs ?? this.endedAtMs,
      endedAtMs: this.endedAtMs,
      completedReps: this.repCount,
      targetReps: this.targetReps,
      peakAngleDeg: this.maxRomDeg,
      maxRomDeg: this.maxRomDeg,
      repResults: [...this.repResults],
      timeInValidRangeMs: Math.round(this.timeInValidRangeMs),
      formViolationCounts: { ...this.violationCounts },
      events: [...this.allEvents],
      faults: [...this.allFaults],
      repScores: [...this.repScores],
      trackingLostCount: this.suspendedEpisodes,
      trackingLostMs: Math.round(this.suspendedMs),
      trackingDropoutPct:
        sessionMs > 0 ? Math.round((this.suspendedMs / sessionMs) * 1000) / 10 : 0,
      // Guided sessions never claim reps — the app owns interval counting,
      // so the rep target can never mark them aborted.
      aborted:
        this.resolvedDefinition.guided === true
          ? false
          : this.targetReps > 0 && this.repCount < this.targetReps,
    };
    return this.summary;
  }

  private buildTick(
    events: FeedbackEvent[],
    angles: SessionAngles,
    extra: { state?: RepState; tracking?: TrackingState } = {},
  ): SessionTick {
    this.allEvents.push(...events);
    return {
      state: extra.state ?? this.state,
      repCount: this.repCount,
      events,
      feedback: events,
      goalReached: this.targetReps > 0 && this.repCount >= this.targetReps,
      currentAngles: angles,
      tracking: extra.tracking,
    };
  }

  private measureAngles(frame: CorrectedFrame): SessionAngles {
    return {
      primaryDeg: this.angleDeg(frame, this.resolvedDefinition.primaryAngle),
      secondaryDeg:
        this.resolvedDefinition.secondaryAngle === undefined
          ? null
          : this.angleDeg(frame, this.resolvedDefinition.secondaryAngle),
    };
  }

  private angleDeg(
    frame: CorrectedFrame,
    spec: { a: number; vertex: number; b: number },
  ): number | null {
    const a = frame.landmarks[spec.a];
    const vertex = frame.landmarks[spec.vertex];
    const b = frame.landmarks[spec.b];
    if (a === undefined || vertex === undefined || b === undefined) {
      return null;
    }
    const angle = jointAngle(a, vertex, b);
    return Number.isFinite(angle) ? angle : null;
  }

  /** Accumulate ROM, time-in-zone, and per-code violation counts. */
  private accumulate(
    timestampMs: number,
    primaryDeg: number | null,
    ruleEvents: FeedbackEvent[],
  ): void {
    if (primaryDeg !== null) {
      const { targetAngleDeg, restAngleDeg } = this.resolvedDefinition.rules;
      if (targetAngleDeg !== undefined) {
        const direction = targetAngleDeg >= (restAngleDeg ?? targetAngleDeg) ? 1 : -1;
        this.maxRomDeg =
          this.maxRomDeg === null
            ? primaryDeg
            : direction > 0
              ? Math.max(this.maxRomDeg, primaryDeg)
              : Math.min(this.maxRomDeg, primaryDeg);

        const tolerance = this.resolvedDefinition.rules.toleranceDeg ?? 8;
        const inZone = Math.abs(primaryDeg - targetAngleDeg) <= tolerance;
        if (
          inZone &&
          this.prevProcessedTs !== null &&
          timestampMs - this.prevProcessedTs <= MAX_FRAME_GAP_MS
        ) {
          this.timeInValidRangeMs += timestampMs - this.prevProcessedTs;
        }
      }
      this.prevProcessedTs = timestampMs;
    }

    for (const e of ruleEvents) {
      if (e.type === 'safety' || e.type === 'form') {
        this.violationCounts[e.code] = (this.violationCounts[e.code] ?? 0) + 1;
      }
    }
  }
}
