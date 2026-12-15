import type { FeedbackEvent } from '@physiomirror/exercise-engine';

/**
 * Overlay joint colouring: which tracked joint (primary/secondary) is in
 * which state. Green (`ok`) = in range / no issue, amber (`form`) = form
 * violation, red (`safety`) = safety violation.
 *
 * Events arrive as rising edges, so a violation colour is held for
 * {@linkcode VIOLATION_HOLD_MS} after the last matching event rather
 * than flashing for a single frame.
 */
export type JointStatus = 'ok' | 'form' | 'safety';

export interface JointStatusState {
  primary: JointStatus;
  secondary: JointStatus;
  /** Timestamp (ms) until which the current non-ok status is held. */
  holdUntilMs: number;
}

export const VIOLATION_HOLD_MS = 1500;

export const JOINT_STATUS_OK: JointStatusState = {
  primary: 'ok',
  secondary: 'ok',
  holdUntilMs: 0,
};

/** Which tracked joint an event complains about. */
function jointFor(event: FeedbackEvent): 'primary' | 'secondary' {
  return event.code === 'SECONDARY_JOINT_OFF' ? 'secondary' : 'primary';
}

/**
 * Fold one frame's feedback events into the joint-status state.
 * `timestampMs` is the frame's own timestamp (works for live + replay).
 */
export function reduceJointStatus(
  prev: JointStatusState,
  events: readonly FeedbackEvent[],
  timestampMs: number,
): JointStatusState {
  let primary: JointStatus = timestampMs <= prev.holdUntilMs ? prev.primary : 'ok';
  let secondary: JointStatus = timestampMs <= prev.holdUntilMs ? prev.secondary : 'ok';
  let holdUntilMs = timestampMs <= prev.holdUntilMs ? prev.holdUntilMs : 0;

  const rank = (s: JointStatus): number => (s === 'safety' ? 2 : s === 'form' ? 1 : 0);
  for (const event of events) {
    // info-level noise (rep progress, encouragement) never colours joints.
    if (event.type === 'progress' || event.type === 'encouragement') continue;
    const status: JointStatus = event.type === 'safety' ? 'safety' : 'form';
    const joint = jointFor(event);
    // safety outranks form on the same joint.
    if (joint === 'primary' && rank(status) >= rank(primary)) {
      primary = status;
    } else if (joint === 'secondary' && rank(status) >= rank(secondary)) {
      secondary = status;
    } else {
      continue;
    }
    holdUntilMs = timestampMs + VIOLATION_HOLD_MS;
  }
  return { primary, secondary, holdUntilMs };
}

/** Map a joint status to its overlay colour. */
export function jointStatusColor(status: JointStatus): string {
  switch (status) {
    case 'safety':
      return '#ef4444'; // red — safety violation
    case 'form':
      return '#f59e0b'; // amber — form issue
    default:
      return '#22c55e'; // green — in range
  }
}
