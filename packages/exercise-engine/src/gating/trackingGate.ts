/**
 * Tracking gate (P1-T2): the single entry decision for every frame, ahead of
 * smoothing, rules, and rep counting.
 *
 * Per frame the gate answers two questions:
 *
 * 1. **Visibility / dropout.** Every `requiredLandmarks` entry must meet
 *    `visibilityThreshold`. A failure starts a dropout: shorter than
 *    `dropoutGraceMs` is *tolerated* — downstream receives the last good
 *    frame with the current timestamp ("hold last good"), so a blink does
 *    not stall a hold or lose a rep. Longer than the grace window the gate
 *    flips to `lost`, emits `TRACKING_LOST` exactly once per episode, and
 *    suspends scoring entirely (no phase machine, no constraints, no reps).
 *    Recovery emits `TRACKING_RECOVERED` once.
 *
 * 2. **View mismatch.** With landmarks visible, `shoulderWidth ÷ torsoLength`
 *    must be *below* `viewRatioThreshold` for `side`-view exercises and
 *    *above* it for `front`-view ones (side-on, the shoulders nearly coincide
 *    in image space). A mismatch that persists for `viewMismatchDwellMs`
 *    emits `VIEW_MISMATCH` once and suspends scoring until corrected —
 *    "reposition message + block scoring".
 *
 * All thresholds below are placeholders pending clinician/device review.
 */

import { torsoLength } from '../geometry/torso.js';
import type { CorrectedFrame } from '../geometry/frame.js';
import type { ExerciseDefinition, FeedbackEvent } from '../types.js';
import { BLAZEPOSE } from '../types.js';
import { DEFAULT_VISIBILITY_THRESHOLD, requiredLandmarksVisible } from '../visibility.js';

/** What the gate decided for the current frame. */
export type TrackingState =
  /** Landmarks visible, correct view — scoring is live. */
  | 'tracking'
  /** Inside the dropout grace window — downstream gets the last good frame. */
  | 'grace'
  /** Dropout exceeded the grace window — scoring suspended. */
  | 'lost'
  /** Camera view does not match the exercise — scoring suspended. */
  | 'view_mismatch';

export interface GateOptions {
  /** Minimum landmark confidence; default {@link DEFAULT_VISIBILITY_THRESHOLD}. */
  visibilityThreshold?: number;
  /**
   * Dropouts shorter than this are tolerated by holding the last good frame.
   * Longer dropouts flip to `lost`. Default 750 ms.
   */
  dropoutGraceMs?: number;
  /**
   * Shoulder-width ÷ torso-length boundary between front and side views.
   * Side-on the ratio reads ~0.1; front-on ~0.5+. Default 0.35 (placeholder).
   */
  viewRatioThreshold?: number;
  /**
   * How long a view mismatch must persist before scoring suspends — damps
   * single-frame jitter. Default 500 ms (placeholder).
   */
  viewMismatchDwellMs?: number;
}

/** Per-call context the session knows and the gate cannot infer. */
export interface GateHints {
  /**
   * True while a rep is in flight. The view check only runs between reps:
   * a camera cannot realistically rotate mid-rep, but compensation faults
   * (e.g. hiking a shoulder during a heel slide) can push the
   * shoulder-width ratio past the threshold — suspending mid-rep for that
   * would mislabel a form fault as a camera problem.
   */
  inFlight?: boolean;
}

export interface GateResult {
  state: TrackingState;
  /**
   * The frame downstream should process: the input frame when `tracking`, a
   * held copy of the last good frame while in `grace`, or `null` when the
   * gate suspends scoring (`lost` / `view_mismatch`).
   */
  frame: CorrectedFrame | null;
  /** Rising-edge events raised by this frame's transition. */
  events: FeedbackEvent[];
  /** True on the first `tracking` frame after a suspended episode. */
  recovered: boolean;
}

const DEFAULTS = {
  visibilityThreshold: DEFAULT_VISIBILITY_THRESHOLD,
  dropoutGraceMs: 750,
  viewRatioThreshold: 0.35,
  viewMismatchDwellMs: 500,
} satisfies Required<GateOptions>;

function event(
  code: string,
  severity: FeedbackEvent['severity'],
  messageKey: string,
): FeedbackEvent {
  return { type: 'form', code, severity, messageKey };
}

export class TrackingGate {
  private readonly opts: Required<GateOptions>;

  private lastGoodFrame: CorrectedFrame | null = null;
  private dropoutSinceMs: number | null = null;
  private lost = false;
  private mismatchSinceMs: number | null = null;
  private mismatchActive = false;

  constructor(
    private readonly definition: ExerciseDefinition,
    options: GateOptions = {},
  ) {
    this.opts = { ...DEFAULTS, ...options };
  }

  get state(): TrackingState {
    if (this.lost) return 'lost';
    if (this.mismatchActive) return 'view_mismatch';
    if (this.dropoutSinceMs !== null) return 'grace';
    return 'tracking';
  }

  /** Gate one aspect-corrected frame. */
  update(frame: CorrectedFrame, hints: GateHints = {}): GateResult {
    const events: FeedbackEvent[] = [];
    const wasSuspended = this.lost || this.mismatchActive;

    if (
      !requiredLandmarksVisible(
        frame,
        this.definition.requiredLandmarks,
        this.opts.visibilityThreshold,
      )
    ) {
      // Dropout bookkeeping. Any prior view-mismatch dwell is moot — the
      // camera can't see the patient at all. A mismatch that was already
      // engaged stays engaged: losing the landmarks can't prove it cleared.
      this.mismatchSinceMs = null;
      if (this.mismatchActive) {
        return { state: 'view_mismatch', frame: null, events, recovered: false };
      }
      this.dropoutSinceMs ??= frame.timestampMs;
      const droppedFor = frame.timestampMs - this.dropoutSinceMs;
      if (droppedFor <= this.opts.dropoutGraceMs && this.lastGoodFrame !== null) {
        // Tolerated: hold the last good landmarks at the current timestamp.
        return {
          state: 'grace',
          frame: { ...this.lastGoodFrame, timestampMs: frame.timestampMs },
          events,
          recovered: false,
        };
      }
      if (!this.lost) {
        this.lost = true;
        events.push(event('TRACKING_LOST', 'warning', 'feedback.form.tracking_lost'));
      }
      return { state: 'lost', frame: null, events, recovered: false };
    }

    // Visible again.
    const wasLost = this.lost;
    this.lost = false;
    this.dropoutSinceMs = null;
    this.lastGoodFrame = frame;

    // View check needs both shoulders + a measurable torso; if it cannot be
    // computed the frame is not penalized (other gates catch real dropouts).
    // It is skipped entirely while a rep is in flight (see GateHints).
    const ratio = hints.inFlight === true ? null : this.shoulderTorsoRatio(frame);
    const mismatched =
      ratio !== null &&
      (this.definition.cameraView === 'side'
        ? ratio >= this.opts.viewRatioThreshold
        : ratio <= this.opts.viewRatioThreshold);

    if (mismatched) {
      this.mismatchSinceMs ??= frame.timestampMs;
      const mismatchedFor = frame.timestampMs - this.mismatchSinceMs;
      if (mismatchedFor >= this.opts.viewMismatchDwellMs) {
        if (!this.mismatchActive) {
          this.mismatchActive = true;
          events.push(
            event(
              'VIEW_MISMATCH',
              'warning',
              this.definition.cameraView === 'side'
                ? 'positioning.turn_sideways'
                : 'positioning.face_camera',
            ),
          );
        }
        return { state: 'view_mismatch', frame: null, events, recovered: false };
      }
    } else {
      this.mismatchSinceMs = null;
      this.mismatchActive = false;
    }

    const recovered = wasSuspended;
    if (recovered && wasLost) {
      events.push(event('TRACKING_RECOVERED', 'info', 'feedback.form.tracking_lost'));
    }
    return { state: 'tracking', frame, events, recovered };
  }

  /** Forget all state (session restart). */
  reset(): void {
    this.lastGoodFrame = null;
    this.dropoutSinceMs = null;
    this.lost = false;
    this.mismatchSinceMs = null;
    this.mismatchActive = false;
  }

  /** shoulderWidth ÷ torsoLength in corrected space, or null when unmeasurable. */
  private shoulderTorsoRatio(frame: CorrectedFrame): number | null {
    const left = frame.landmarks[BLAZEPOSE.LEFT_SHOULDER];
    const right = frame.landmarks[BLAZEPOSE.RIGHT_SHOULDER];
    if (
      left === undefined ||
      right === undefined ||
      left.visibility < this.opts.visibilityThreshold ||
      right.visibility < this.opts.visibilityThreshold
    ) {
      return null;
    }
    const torso = torsoLength(frame, this.opts.visibilityThreshold);
    if (torso === null) {
      return null;
    }
    const width = Math.hypot(right.x - left.x, right.y - left.y);
    return width / torso;
  }
}
