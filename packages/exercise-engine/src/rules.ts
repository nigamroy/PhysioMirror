/**
 * Rule evaluation: turn a frame + exercise definition into feedback events.
 *
 * Rules are data-driven — thresholds come from `ExerciseDefinition.rules`,
 * which is always clinician-set (see `requiresClinicianReview`). Supported
 * rules (spec names in parentheses):
 *
 * - `minAngleDeg` (`angle_min`) / `maxAngleDeg` (`angle_max`): hard safety
 *   limits on the primary angle — crossing them raises a `critical` event.
 * - `maxSpeedDegPerSec` (`max_speed_deg_per_sec`): angular-velocity limit on
 *   the primary angle — needs two frames, so it only runs in the stateful
 *   {@link RuleEngine}.
 * - `secondaryAngle` + `keepStraightToleranceDeg` (`keep_straight`): a
 *   secondary joint must stay within tolerance of `keepStraightReferenceDeg`
 *   (default 180°) — a form warning.
 * - `holdMs` (`hold_seconds`) is enforced by {@link RepStateMachine}, which
 *   owns the rep lifecycle; progress/encouragement events are emitted there
 *   and by {@link ExerciseSession}.
 *
 * Every event is emitted once per violation episode (rising edge): a code
 * re-fires only after the condition has cleared.
 */

import { jointAngle } from './geometry/index.js';
import type { CorrectedFrame } from './geometry/frame.js';
import type { AngleSpec, ExerciseDefinition, FeedbackEvent } from './types.js';

/** Output of evaluating all rules for one frame. */
export interface RuleEvaluation {
  /** Feedback events raised this frame, most severe first. */
  events: FeedbackEvent[];
  /** True if no `critical` safety event was raised. */
  safeToContinue: boolean;
}

const DEFAULT_KEEP_STRAIGHT_REFERENCE_DEG = 180;

function makeEvent(
  type: FeedbackEvent['type'],
  code: string,
  severity: FeedbackEvent['severity'],
  messageKey: string,
): FeedbackEvent {
  return { type, code, severity, messageKey };
}

function angleAt(frame: CorrectedFrame, spec: AngleSpec): number | null {
  const a = frame.landmarks[spec.a];
  const vertex = frame.landmarks[spec.vertex];
  const b = frame.landmarks[spec.b];
  if (a === undefined || vertex === undefined || b === undefined) {
    return null;
  }
  const angle = jointAngle(a, vertex, b);
  return Number.isFinite(angle) ? angle : null;
}

/**
 * Stateful per-frame rule evaluator. Keeps the previous primary angle for
 * the speed rule and the set of currently-active violation codes so each
 * code fires once per episode.
 */
export class RuleEngine {
  private prevAngleDeg: number | null = null;
  private prevTimestampMs: number | null = null;
  private readonly activeCodes = new Set<string>();

  constructor(readonly definition: ExerciseDefinition) {}

  /** Evaluate every rule against one aspect-corrected frame. */
  evaluate(frame: CorrectedFrame): RuleEvaluation {
    const events: FeedbackEvent[] = [];
    const rules = this.definition.rules;
    const angle = angleAt(frame, this.definition.primaryAngle);

    if (angle !== null) {
      this.checkLimits(angle, rules.minAngleDeg, rules.maxAngleDeg, events);
      this.checkSpeed(angle, frame.timestampMs, rules.maxSpeedDegPerSec, events);
      this.prevAngleDeg = angle;
      this.prevTimestampMs = frame.timestampMs;
    }

    this.checkSecondary(frame, events);

    events.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
    return {
      events,
      safeToContinue: !events.some((e) => e.severity === 'critical'),
    };
  }

  /** Forget speed state and active codes (e.g. on session restart). */
  reset(): void {
    this.prevAngleDeg = null;
    this.prevTimestampMs = null;
    this.activeCodes.clear();
  }

  /** Rising-edge emit: fires `code` only while `active` newly holds. */
  private raise(
    code: string,
    active: boolean,
    events: FeedbackEvent[],
    make: () => FeedbackEvent,
  ): void {
    if (active) {
      if (!this.activeCodes.has(code)) {
        this.activeCodes.add(code);
        events.push(make());
      }
    } else {
      this.activeCodes.delete(code);
    }
  }

  /** `angle_min` / `angle_max` hard safety bounds on the primary angle. */
  private checkLimits(
    angle: number,
    minDeg: number | undefined,
    maxDeg: number | undefined,
    events: FeedbackEvent[],
  ): void {
    this.raise('ANGLE_BELOW_MIN', minDeg !== undefined && angle < minDeg, events, () =>
      makeEvent('safety', 'ANGLE_BELOW_MIN', 'critical', 'feedback.safety.angle_below_min'),
    );
    this.raise('ANGLE_ABOVE_MAX', maxDeg !== undefined && angle > maxDeg, events, () =>
      makeEvent('safety', 'ANGLE_ABOVE_MAX', 'critical', 'feedback.safety.angle_above_max'),
    );
  }

  /** `max_speed_deg_per_sec`: angular-velocity limit on the primary angle. */
  private checkSpeed(
    angle: number,
    timestampMs: number,
    maxSpeedDegPerSec: number | undefined,
    events: FeedbackEvent[],
  ): void {
    let speed: number | null = null;
    if (this.prevAngleDeg !== null && this.prevTimestampMs !== null) {
      const dtSeconds = (timestampMs - this.prevTimestampMs) / 1000;
      if (dtSeconds > 0) {
        speed = Math.abs(angle - this.prevAngleDeg) / dtSeconds;
      }
    }
    this.raise(
      'SPEED_EXCEEDED',
      maxSpeedDegPerSec !== undefined && speed !== null && speed > maxSpeedDegPerSec,
      events,
      () => makeEvent('safety', 'SPEED_EXCEEDED', 'warning', 'feedback.safety.speed_exceeded'),
    );
  }

  /**
   * `keep_straight`: the secondary angle must stay within
   * `keepStraightToleranceDeg` of `keepStraightReferenceDeg` (default 180°).
   */
  private checkSecondary(frame: CorrectedFrame, events: FeedbackEvent[]): void {
    const secondary = this.definition.secondaryAngle;
    const tolerance = this.definition.rules.keepStraightToleranceDeg;
    if (secondary === undefined || tolerance === undefined) {
      this.activeCodes.delete('SECONDARY_JOINT_OFF');
      return;
    }
    const angle = angleAt(frame, secondary);
    const reference =
      this.definition.rules.keepStraightReferenceDeg ?? DEFAULT_KEEP_STRAIGHT_REFERENCE_DEG;
    this.raise(
      'SECONDARY_JOINT_OFF',
      angle !== null && Math.abs(angle - reference) > tolerance,
      events,
      () => makeEvent('form', 'SECONDARY_JOINT_OFF', 'warning', 'feedback.form.keep_straight'),
    );
  }
}

function severityRank(severity: FeedbackEvent['severity']): number {
  switch (severity) {
    case 'critical':
      return 2;
    case 'warning':
      return 1;
    case 'info':
      return 0;
  }
}

/**
 * Stateless single-frame evaluation: hard limits and `keep_straight` run;
 * `max_speed_deg_per_sec` is inert because speed needs two frames. Sessions
 * use a persistent {@link RuleEngine} instead.
 */
export function evaluateRules(
  definition: ExerciseDefinition,
  frame: CorrectedFrame,
): RuleEvaluation {
  return new RuleEngine(definition).evaluate(frame);
}
