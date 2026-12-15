/**
 * Per-rep finite state machine.
 *
 * Drives {@link RepState} transitions from smoothed primary-angle samples:
 * idle → moving_to_target → holding → returning → rep_complete.
 *
 * Jitter safety comes from two hysteresis pairs:
 * - the target zone is entered at `target ± (tolerance − hysteresis)` but only
 *   exited at `target ± (tolerance + hysteresis)`, and
 * - a rep only completes after returning near rest, and a new rep only starts
 *   after a larger excursion away from rest (`startExcursionDeg` >
 *   `returnToleranceDeg`), so oscillation at either boundary cannot
 *   double-count.
 */

import { jointAngle } from './geometry/index.js';
import type { CorrectedFrame } from './geometry/frame.js';
import type { ExerciseDefinition, FeedbackEvent, RepResult, RepState } from './types.js';

/** One output tick of the state machine for one input frame. */
export interface RepTick {
  state: RepState;
  /** Total completed reps since construction/reset. */
  repCount: number;
  /** Current primary-angle measurement, or null if not computable. */
  angleDeg: number | null;
  /** Feedback events emitted by this transition (usually empty). */
  events: FeedbackEvent[];
  /** Set on the tick where a rep completes. */
  repResult?: RepResult;
}

const DEFAULT_TOLERANCE_DEG = 8;
const DEFAULT_HYSTERESIS_DEG = 4;
const DEFAULT_START_EXCURSION_DEG = 15;
const DEFAULT_RETURN_TOLERANCE_DEG = 10;
/** EMA weight for the self-calibrating rest baseline while `idle`. */
const BASELINE_EMA = 0.2;

function event(
  type: FeedbackEvent['type'],
  code: string,
  severity: FeedbackEvent['severity'],
  messageKey: string,
): FeedbackEvent {
  return { type, code, severity, messageKey };
}

export class RepStateMachine {
  private currentState: RepState = 'idle';
  private completedReps = 0;

  /** EMA rest baseline, used when `rules.restAngleDeg` is absent. */
  private baseline: number | null = null;
  /** +1 when the target is above rest (extension), −1 below (flexion). */
  private direction: 1 | -1 = 1;
  private inTargetZone = false;
  private holdStartMs: number | null = null;
  private holdSatisfied = false;
  private repPeak: number | null = null;
  private repStartMs: number | null = null;
  private repViolations = new Set<string>();
  private halfwayEncouraged = false;

  constructor(readonly definition: ExerciseDefinition) {}

  get state(): RepState {
    return this.currentState;
  }

  get repCount(): number {
    return this.completedReps;
  }

  /**
   * Advance the machine by one frame.
   *
   * @param violationCodes safety/form rule codes firing on this frame; they
   *   are accumulated into the in-flight rep's {@link RepResult}.
   */
  update(frame: CorrectedFrame, violationCodes: readonly string[] = []): RepTick {
    const angle = this.primaryAngleDeg(frame);
    if (angle === null) {
      return this.tick(null);
    }

    const rules = this.definition.rules;
    const target = rules.targetAngleDeg;
    if (target === undefined) {
      // No rep target configured — observe only.
      return this.tick(angle);
    }

    const tolerance = rules.toleranceDeg ?? DEFAULT_TOLERANCE_DEG;
    const hysteresis = Math.min(rules.hysteresisDeg ?? DEFAULT_HYSTERESIS_DEG, tolerance * 0.8);
    const startExcursion = rules.startExcursionDeg ?? DEFAULT_START_EXCURSION_DEG;
    const holdMs = rules.holdMs ?? 0;
    const now = frame.timestampMs;
    const events: FeedbackEvent[] = [];

    for (const code of violationCodes) {
      if (this.currentState !== 'idle') {
        this.repViolations.add(code);
      }
    }

    switch (this.currentState) {
      case 'idle': {
        this.baseline =
          this.baseline === null ? angle : this.baseline + BASELINE_EMA * (angle - this.baseline);
        const rest = rules.restAngleDeg ?? this.baseline;
        this.direction = target >= rest ? 1 : -1;
        if ((angle - rest) * this.direction > startExcursion) {
          this.currentState = 'moving_to_target';
          this.repStartMs = now;
          this.repPeak = angle;
          this.inTargetZone = false;
          this.holdSatisfied = false;
          this.holdStartMs = null;
          for (const code of violationCodes) {
            this.repViolations.add(code);
          }
        }
        break;
      }

      case 'moving_to_target': {
        this.trackPeak(angle);
        this.updateZone(angle, target, tolerance, hysteresis);
        if (this.inTargetZone) {
          this.currentState = 'holding';
          this.holdStartMs = now;
          if (holdMs <= 0) {
            this.holdSatisfied = true;
            this.currentState = 'returning';
          }
        } else if (this.backAtRest(angle)) {
          events.push(this.abortRep());
        }
        break;
      }

      case 'holding': {
        this.trackPeak(angle);
        this.updateZone(angle, target, tolerance, hysteresis);
        if (!this.inTargetZone) {
          // Left the zone early → attempt continues in moving_to_target;
          // left it after a satisfied hold → the rep is returning.
          this.currentState = this.holdSatisfied ? 'returning' : 'moving_to_target';
          this.holdStartMs = null;
        } else if (
          this.holdSatisfied ||
          (this.holdStartMs !== null && now - this.holdStartMs >= holdMs)
        ) {
          this.holdSatisfied = true;
          this.currentState = 'returning';
        }
        break;
      }

      case 'returning': {
        this.trackPeak(angle);
        // The rep counts when the angle comes back near rest. Re-entering
        // the target zone does not re-trigger the hold — it is already
        // satisfied — the rep simply remains "returning".
        if (this.backAtRest(angle)) {
          return this.completeRep(now, angle, events);
        }
        break;
      }

      case 'rep_complete': {
        // Transient — handled inside completeRep; unreachable between ticks.
        break;
      }
    }

    return this.tick(angle, events);
  }

  /** Return to `idle` without changing the completed-rep count. */
  reset(): void {
    this.currentState = 'idle';
    this.baseline = null;
    this.inTargetZone = false;
    this.holdSatisfied = false;
    this.holdStartMs = null;
    this.repPeak = null;
    this.repStartMs = null;
    this.repViolations = new Set();
  }

  private primaryAngleDeg(frame: CorrectedFrame): number | null {
    const { a, vertex, b } = this.definition.primaryAngle;
    const la = frame.landmarks[a];
    const lv = frame.landmarks[vertex];
    const lb = frame.landmarks[b];
    if (la === undefined || lv === undefined || lb === undefined) {
      return null;
    }
    const angle = jointAngle(la, lv, lb);
    return Number.isFinite(angle) ? angle : null;
  }

  /** Rest reference for the current attempt. */
  private rest(): number {
    return this.definition.rules.restAngleDeg ?? this.baseline ?? 0;
  }

  /** True when the angle has returned within `returnTolerance` of rest. */
  private backAtRest(angle: number): boolean {
    const tolerance = Math.min(
      this.definition.rules.returnToleranceDeg ?? DEFAULT_RETURN_TOLERANCE_DEG,
      (this.definition.rules.startExcursionDeg ?? DEFAULT_START_EXCURSION_DEG) * 0.75,
    );
    return (angle - this.rest()) * this.direction <= tolerance;
  }

  private trackPeak(angle: number): void {
    this.repPeak =
      this.repPeak === null
        ? angle
        : this.direction > 0
          ? Math.max(this.repPeak, angle)
          : Math.min(this.repPeak, angle);
  }

  /** Hysteretic target-zone membership. */
  private updateZone(angle: number, target: number, tolerance: number, hysteresis: number): void {
    const distance = Math.abs(angle - target);
    this.inTargetZone = this.inTargetZone
      ? distance <= tolerance + hysteresis
      : distance <= tolerance - hysteresis;
  }

  /** Abort the in-flight rep back to `idle` with a form cue. */
  private abortRep(): FeedbackEvent {
    this.currentState = 'idle';
    this.baseline = null;
    this.inTargetZone = false;
    this.repPeak = null;
    this.repStartMs = null;
    this.repViolations = new Set();
    return event('form', 'REP_INCOMPLETE', 'info', 'feedback.form.rep_incomplete');
  }

  /** Count the rep, emit progress/encouragement, return to `idle`. */
  private completeRep(now: number, angle: number, events: FeedbackEvent[]): RepTick {
    this.completedReps += 1;
    const repResult: RepResult = {
      repIndex: this.completedReps,
      startMs: this.repStartMs ?? now,
      endMs: now,
      peakAngleDeg: this.repPeak ?? 0,
      valid: this.repViolations.size === 0,
      violationCodes: [...this.repViolations].sort(),
    };

    events.push(event('progress', 'REP_COUNT', 'info', 'feedback.progress.rep_count'));
    const target = this.definition.rules.repTargetCount;
    if (target !== undefined && target > 0) {
      if (
        !this.halfwayEncouraged &&
        this.completedReps >= Math.ceil(target / 2) &&
        this.completedReps < target
      ) {
        this.halfwayEncouraged = true;
        events.push(event('encouragement', 'HALFWAY', 'info', 'feedback.encouragement.halfway'));
      }
      if (this.completedReps >= target) {
        events.push(
          event('encouragement', 'GOAL_REACHED', 'info', 'feedback.encouragement.goal_reached'),
        );
      }
    }

    // Report `rep_complete` for this tick, then park in `idle`.
    this.currentState = 'idle';
    this.baseline = null;
    this.inTargetZone = false;
    this.holdSatisfied = false;
    this.holdStartMs = null;
    this.repPeak = null;
    this.repStartMs = null;
    this.repViolations = new Set();

    return {
      state: 'rep_complete',
      repCount: this.completedReps,
      angleDeg: angle,
      events,
      repResult,
    };
  }

  private tick(angleDeg: number | null, events: FeedbackEvent[] = []): RepTick {
    return {
      state: this.currentState,
      repCount: this.completedReps,
      angleDeg,
      events,
    };
  }
}
