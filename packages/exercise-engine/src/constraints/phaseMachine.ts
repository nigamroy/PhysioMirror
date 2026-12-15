/**
 * Constraint-path phase machine (P1-T3):
 * `setup → lift → hold → lower → rest`.
 *
 * Driven by the definition's `primarySignal` (default: `primaryAngle` as an
 * `angle` signal) and the `rules` band interpreted in signal units —
 * `restAngleDeg`, `targetAngleDeg`, `toleranceDeg`, `hysteresisDeg`,
 * `startExcursionDeg`, `returnToleranceDeg`, `holdMs`. Direction comes from
 * `definition.increasing` when set (`false` = the signal descends toward the
 * target, e.g. wall squat), else inferred from rest vs target.
 *
 * The core behavior: **the hold timer accumulates only while the signal is
 * inside the target zone AND no `blocksHold` constraint is violated.** A
 * knee bending at second 3 of a 5 s hold pauses the timer; correcting it
 * resumes accumulation. Leaving the zone before the hold is satisfied drops
 * the attempt back to `lift` and resets the accumulated hold.
 *
 * When the tracking gate suspends the session the machine is simply not
 * updated — the hold timer freezes. `ctx.resumed` marks the first frame
 * after a suspension so the lost interval never counts toward the hold.
 */

import type { ExercisePhase } from '@physiomirror/exercise-schema';
import type { CorrectedFrame } from '../geometry/frame.js';
import type { Signal } from '../signals/types.js';
import type { ExerciseDefinition, FeedbackEvent } from '../types.js';
import { signalFromSpec } from './signalFromSpec.js';
import type { RepAttempt } from './types.js';

const DEFAULT_TOLERANCE = 8;
const DEFAULT_HYSTERESIS = 4;
const DEFAULT_START_EXCURSION = 15;
const DEFAULT_RETURN_TOLERANCE = 10;
/** EMA weight for the self-calibrating rest baseline while at rest. */
const BASELINE_EMA = 0.2;

export interface PhaseUpdateContext {
  /** Any active `blocksHold` fault pauses hold accumulation this frame. */
  holdBlocked: boolean;
  /** First frame after a suspended episode — contributes zero elapsed time. */
  resumed: boolean;
  /** Rule violation codes firing this frame; recorded onto the attempt. */
  violationCodes: readonly string[];
}

export interface PhaseTick {
  phase: ExercisePhase;
  /** Set on the frame a new rep attempt begins (rest → lift). */
  repStarted: boolean;
  /** Set on the frame a rep cycle completes (lower → rest). */
  repAttempt?: RepAttempt;
  /** Events raised by transitions (currently only REP_INCOMPLETE). */
  events: FeedbackEvent[];
  /** Clean hold time accumulated for the in-flight attempt, in ms. */
  holdAccumulatedMs: number;
  holdSatisfied: boolean;
  /** Current primary-signal value, or null when unavailable. */
  signalValue: number | null;
}

export class ExercisePhaseMachine {
  private readonly signal: Signal;
  private readonly direction: 1 | -1;

  private phase: ExercisePhase = 'setup';
  private attempts = 0;

  private baseline: number | null = null;
  private inTargetZone = false;
  private holdAccumulatedMs = 0;
  private holdSatisfied = false;
  private lastTs: number | null = null;
  private repStartMs: number | null = null;
  private repPeak: number | null = null;
  private liftMs: number | null = null;
  private lowerStartMs: number | null = null;
  private repViolations = new Set<string>();

  constructor(private readonly definition: ExerciseDefinition) {
    this.signal = signalFromSpec(
      definition.primarySignal ?? {
        kind: 'angle',
        a: definition.primaryAngle.a,
        vertex: definition.primaryAngle.vertex,
        b: definition.primaryAngle.b,
      },
    );
    const rules = definition.rules;
    this.direction =
      definition.increasing === undefined
        ? (rules.targetAngleDeg ?? 0) >= (rules.restAngleDeg ?? 0)
          ? 1
          : -1
        : definition.increasing
          ? 1
          : -1;
  }

  get currentPhase(): ExercisePhase {
    return this.phase;
  }

  /** Completed rep cycles (counted and uncounted alike — the scorer decides). */
  get attemptCount(): number {
    return this.attempts;
  }

  /** Hold time accumulated for the in-flight attempt, in ms. */
  get holdMsAccumulated(): number {
    return this.holdAccumulatedMs;
  }

  update(
    frame: CorrectedFrame,
    history: readonly CorrectedFrame[],
    ctx: PhaseUpdateContext,
  ): PhaseTick {
    const result = this.signal(frame, history);
    if (!('value' in result)) {
      // Primary signal missing — consume the timestamp so the gap never
      // leaks into the hold timer, and leave the machine untouched.
      this.lastTs = frame.timestampMs;
      return this.tick(null, ctx.resumed);
    }
    const value = result.value;
    const now = frame.timestampMs;
    const dt = ctx.resumed || this.lastTs === null ? 0 : Math.max(0, now - this.lastTs);
    this.lastTs = now;

    const rules = this.definition.rules;
    const target = rules.targetAngleDeg;
    const events: FeedbackEvent[] = [];

    if (target === undefined) {
      return this.tick(value, ctx.resumed);
    }

    const tolerance = rules.toleranceDeg ?? DEFAULT_TOLERANCE;
    const hysteresis = Math.min(rules.hysteresisDeg ?? DEFAULT_HYSTERESIS, tolerance * 0.8);
    const startExcursion = rules.startExcursionDeg ?? DEFAULT_START_EXCURSION;
    const holdMs = rules.holdMs ?? 0;

    if (this.phase !== 'setup' && this.phase !== 'rest') {
      for (const code of ctx.violationCodes) {
        this.repViolations.add(code);
      }
    }

    switch (this.phase) {
      case 'setup':
      case 'rest': {
        this.baseline =
          this.baseline === null ? value : this.baseline + BASELINE_EMA * (value - this.baseline);
        const rest = rules.restAngleDeg ?? this.baseline;
        if ((value - rest) * this.direction > startExcursion) {
          this.phase = 'lift';
          this.repStartMs = now;
          this.repPeak = value;
          this.liftMs = null;
          this.lowerStartMs = null;
          this.holdAccumulatedMs = 0;
          this.holdSatisfied = false;
          this.inTargetZone = false;
          for (const code of ctx.violationCodes) {
            this.repViolations.add(code);
          }
          return { ...this.tick(value, ctx.resumed, events), repStarted: true };
        }
        break;
      }

      case 'lift': {
        this.trackPeak(value);
        this.updateZone(value, target, tolerance, hysteresis);
        if (this.inTargetZone) {
          this.phase = 'hold';
          this.liftMs = now - (this.repStartMs ?? now);
          if (holdMs <= 0) {
            this.holdSatisfied = true;
            this.phase = 'lower';
            this.lowerStartMs = now;
          }
        } else if (this.backAtRest(value)) {
          this.abort(events);
        }
        break;
      }

      case 'hold': {
        this.trackPeak(value);
        this.updateZone(value, target, tolerance, hysteresis);
        if (!this.inTargetZone) {
          // Left the zone before satisfying the hold — the attempt continues
          // in `lift` and the hold clock restarts on re-entry.
          this.phase = 'lift';
          this.holdAccumulatedMs = 0;
        } else {
          if (!ctx.holdBlocked) {
            this.holdAccumulatedMs += dt;
          }
          if (this.holdAccumulatedMs >= holdMs) {
            this.holdSatisfied = true;
            this.phase = 'lower';
            this.lowerStartMs = now;
          }
        }
        break;
      }

      case 'lower': {
        this.trackPeak(value);
        if (this.backAtRest(value)) {
          return this.completeRep(now, value, events);
        }
        break;
      }
    }

    return this.tick(value, ctx.resumed, events);
  }

  /**
   * Abort the in-flight attempt (e.g. tracking loss — a rep whose hold
   * completion was never observed must not count). Returns the transition
   * events (REP_INCOMPLETE); empty when nothing was in flight.
   */
  abortAttempt(): FeedbackEvent[] {
    const events: FeedbackEvent[] = [];
    if (this.phase !== 'setup' && this.phase !== 'rest') {
      this.abort(events);
    }
    return events;
  }

  /** Reset to `setup`, forgetting the in-flight attempt. */
  reset(): void {
    this.phase = 'setup';
    this.baseline = null;
    this.inTargetZone = false;
    this.holdAccumulatedMs = 0;
    this.holdSatisfied = false;
    this.lastTs = null;
    this.repStartMs = null;
    this.repPeak = null;
    this.liftMs = null;
    this.lowerStartMs = null;
    this.repViolations = new Set();
  }

  private tick(
    signalValue: number | null,
    _resumed: boolean,
    events: FeedbackEvent[] = [],
  ): PhaseTick {
    return {
      phase: this.phase,
      repStarted: false,
      events,
      holdAccumulatedMs: this.holdAccumulatedMs,
      holdSatisfied: this.holdSatisfied,
      signalValue,
    };
  }

  private rest(): number {
    return this.definition.rules.restAngleDeg ?? this.baseline ?? 0;
  }

  private backAtRest(value: number): boolean {
    const tolerance = Math.min(
      this.definition.rules.returnToleranceDeg ?? DEFAULT_RETURN_TOLERANCE,
      (this.definition.rules.startExcursionDeg ?? DEFAULT_START_EXCURSION) * 0.75,
    );
    return (value - this.rest()) * this.direction <= tolerance;
  }

  private trackPeak(value: number): void {
    this.repPeak =
      this.repPeak === null
        ? value
        : this.direction > 0
          ? Math.max(this.repPeak, value)
          : Math.min(this.repPeak, value);
  }

  private updateZone(value: number, target: number, tolerance: number, hysteresis: number): void {
    const distance = Math.abs(value - target);
    this.inTargetZone = this.inTargetZone
      ? distance <= tolerance + hysteresis
      : distance <= tolerance - hysteresis;
  }

  /** Drop the in-flight attempt back to `setup` with an incomplete cue. */
  private abort(events: FeedbackEvent[]): void {
    this.phase = 'setup';
    this.inTargetZone = false;
    this.holdAccumulatedMs = 0;
    this.holdSatisfied = false;
    this.repStartMs = null;
    this.repPeak = null;
    this.liftMs = null;
    this.lowerStartMs = null;
    this.repViolations = new Set();
    events.push({
      type: 'form',
      code: 'REP_INCOMPLETE',
      severity: 'info',
      messageKey: 'feedback.form.rep_incomplete',
    });
  }

  private completeRep(now: number, value: number, events: FeedbackEvent[]): PhaseTick {
    this.attempts += 1;
    const repAttempt: RepAttempt = {
      startMs: this.repStartMs ?? now,
      endMs: now,
      peakValue: this.repPeak ?? value,
      holdAchievedMs: this.holdAccumulatedMs,
      liftMs: this.liftMs ?? 0,
      lowerMs: this.lowerStartMs === null ? 0 : now - this.lowerStartMs,
      violationCodes: [...this.repViolations].sort(),
    };
    this.phase = 'rest';
    this.inTargetZone = false;
    this.holdAccumulatedMs = 0;
    this.holdSatisfied = false;
    this.repStartMs = null;
    this.repPeak = null;
    this.liftMs = null;
    this.lowerStartMs = null;
    this.repViolations = new Set();
    return {
      phase: this.phase,
      repStarted: false,
      repAttempt,
      events,
      holdAccumulatedMs: repAttempt.holdAchievedMs,
      holdSatisfied: true,
      signalValue: value,
    };
  }
}
