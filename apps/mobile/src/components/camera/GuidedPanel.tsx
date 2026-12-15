import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';

import { GlassCard } from './GlassCard';
import { HoldRing } from './HoldRing';

/** Countdown tick granularity — the ring text is whole seconds anyway. */
const TICK_MS = 100;

export type GuidedMode = 'work' | 'rest';

export interface GuidedPanelProps {
  /** Seconds per work ("squeeze/hold") interval. */
  workSec: number;
  /** Seconds per rest interval; 0 skips rest entirely. */
  restSec: number;
  /** Total number of work intervals in the dose. */
  totalIntervals: number;
  /** Freeze the countdown while the session is paused. */
  paused: boolean;
  /** Resolved instruction shown during the work interval. */
  instruction: string;
  /** Resolved instruction for rest intervals (falls back to a generic "Rest"). */
  restInstruction?: string;
  /** Fired on each work↔rest transition (voice announcements). */
  onTransition?: (mode: GuidedMode, interval: number) => void;
  /** Fired when each work interval completes (1-based count). */
  onIntervalComplete?: (completed: number) => void;
  /** Fired once after the last interval finishes. */
  onDone?: () => void;
  testID?: string;
}

/**
 * Timer-driven panel for guided isometric exercises (quad sets, ankle pumps,
 * glute sets — D7): a camera can't score a motionless contraction, so these
 * run a work-interval → rest-interval countdown for the prescribed dose
 * instead of rep/fault tracking. Shows the current instruction, a countdown
 * ring, and the interval counter; transitions are surfaced via callbacks so
 * the screen can announce them through CoachVoice.
 */
export function GuidedPanel({
  workSec,
  restSec,
  totalIntervals,
  paused,
  instruction,
  restInstruction,
  onTransition,
  onIntervalComplete,
  onDone,
  testID,
}: GuidedPanelProps) {
  const { t } = useTranslation();

  // Mutable countdown state — the interval callback below is the single
  // writer; `view` mirrors it into render state at 10 Hz.
  const modeRef = useRef<GuidedMode>('work');
  const intervalRef = useRef(1);
  const remainingRef = useRef(workSec * 1000);
  const doneRef = useRef(false);
  const pausedRef = useRef(paused);
  const [view, setView] = useState({
    mode: 'work' as GuidedMode,
    interval: 1,
    remainingMs: workSec * 1000,
  });

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  // Announce the first work interval on mount.
  useEffect(() => {
    onTransition?.('work', 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      if (pausedRef.current || doneRef.current) return;
      remainingRef.current -= TICK_MS;
      if (remainingRef.current <= 0) {
        if (modeRef.current === 'work') {
          // Work interval ends → count it, then rest (unless this was the
          // last interval — no trailing rest after the dose is done).
          const completed = intervalRef.current;
          onIntervalComplete?.(completed);
          if (completed >= totalIntervals) {
            doneRef.current = true;
            onDone?.();
          } else if (restSec > 0) {
            modeRef.current = 'rest';
            remainingRef.current = restSec * 1000;
            onTransition?.('rest', completed);
          } else {
            intervalRef.current = completed + 1;
            remainingRef.current = workSec * 1000;
            onTransition?.('work', completed + 1);
          }
        } else {
          // Rest interval ends → next work interval.
          intervalRef.current += 1;
          modeRef.current = 'work';
          remainingRef.current = workSec * 1000;
          onTransition?.('work', intervalRef.current);
        }
      }
      setView({
        mode: modeRef.current,
        interval: intervalRef.current,
        remainingMs: Math.max(0, remainingRef.current),
      });
    }, TICK_MS);
    return () => clearInterval(id);
    // Callbacks/params are stable for a mounted session — restarting the
    // timer mid-exercise would lose the countdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalMs = (view.mode === 'work' ? workSec : restSec) * 1000;

  return (
    <GlassCard
      testID={testID ?? 'guided-panel'}
      style={{ paddingHorizontal: 24, paddingVertical: 18, alignItems: 'center' }}
    >
      <Text
        testID="guided-instruction"
        // Work↔rest transitions are the exercise — announce them.
        accessibilityLiveRegion="polite"
        style={{ color: '#ffffff', fontSize: 18, fontWeight: '800', textAlign: 'center' }}
      >
        {view.mode === 'work' ? instruction : (restInstruction ?? t('guided.rest'))}
      </Text>
      <Text style={{ color: 'rgba(226,232,240,0.75)', fontSize: 13, marginTop: 4 }}>
        {t('guided.interval', { current: view.interval, total: totalIntervals })}
      </Text>
      <HoldRing
        testID="guided-ring"
        remainingMs={view.remainingMs}
        totalMs={totalMs}
        label={view.mode === 'work' ? t('guided.hold') : t('guided.rest')}
      />
    </GlassCard>
  );
}
