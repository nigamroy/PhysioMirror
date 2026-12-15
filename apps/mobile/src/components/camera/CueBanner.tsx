import { useTranslation } from 'react-i18next';
import type { CueDecision, FaultSeverity, TrackingState } from '@physiomirror/exercise-engine';

import { CueToast, type CueTone } from './CueToast';

/** Fault severities map onto the existing toast palette. */
const SEVERITY_TONE: Record<FaultSeverity, CueTone> = {
  info: 'info',
  warning: 'form',
  critical: 'safety',
};

/** True while the gate has suspended scoring — all form feedback hides. */
export function trackingSuspended(state: TrackingState | undefined): boolean {
  return state === 'lost' || state === 'view_mismatch';
}

export interface CueBannerProps {
  /** The arbiter's current cue; null renders nothing. */
  cue: CueDecision | null;
  /** Monotonic counter bumped on each `cueChanged` edge — remounts the toast so the entrance animation replays. */
  nonce?: number;
  /** Gate state: 'lost'/'view_mismatch' suppress the banner entirely. */
  tracking?: TrackingState;
  /** "Larger text" preset — forwarded to the underlying toast. */
  largeText?: boolean;
  testID?: string;
}

/**
 * Persistent cue banner driven by the engine's CueArbiter (P1-T5): shows the
 * single CueDecision the arbiter selected for this frame — severity-coloured
 * (info → blue, warning → amber, critical → red) with localized text from
 * `cue.cueKey`. Unlike the event-driven CueToast this is state-driven: it
 * stays up while the cue is active and unmounts when the arbiter goes
 * silent. `nonce` retriggers the slide-in when the arbiter re-decides.
 */
export function CueBanner({
  cue,
  nonce = 0,
  tracking = 'tracking',
  largeText = false,
  testID,
}: CueBannerProps) {
  const { t } = useTranslation();
  if (cue === null || trackingSuspended(tracking)) return null;
  return (
    <CueToast
      key={`${cue.constraintId}:${cue.cueKey}:${nonce}`}
      testID={testID}
      text={t(cue.cueKey)}
      tone={SEVERITY_TONE[cue.severity]}
      largeText={largeText}
    />
  );
}
