import { Text } from 'react-native';

import { AnimatedNumber } from './motion/AnimatedNumber';
import { AnimatedRing } from './motion/AnimatedRing';

interface AdherenceRingProps {
  /** Completion percentage; values outside [0, 100] are clamped for the arc. */
  pct: number;
  /** Outer diameter in px (default 64). */
  size?: number;
  strokeWidth?: number;
  /** Center label; defaults to the rounded percentage (count-up animated). */
  label?: string;
  /** When false the arc + number render statically (default true). */
  animated?: boolean;
  testID?: string;
}

const TRACK_COLOR = '#e2e8f0'; // slate-200
const PROGRESS_COLOR = '#0369a1'; // sky-700

/**
 * Weekly-adherence ring: a slate track circle with a sky progress arc and
 * the percentage (or a caller-provided label) centered underneath. The
 * arc draws on and the percentage counts up via the motion kit.
 */
export function AdherenceRing({
  pct,
  size = 64,
  strokeWidth = 7,
  label,
  animated = true,
  testID,
}: AdherenceRingProps) {
  return (
    <AnimatedRing
      testID={testID}
      pct={pct}
      size={size}
      strokeWidth={strokeWidth}
      trackColor={TRACK_COLOR}
      progressColor={PROGRESS_COLOR}
      animated={animated}
    >
      {label !== undefined ? (
        <Text className="text-sm font-bold text-sky-800">{label}</Text>
      ) : (
        <AnimatedNumber
          value={Math.round(Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0)}
          format={(n) => `${Math.round(n)}%`}
          animated={animated}
          className="text-sm font-bold text-sky-800"
        />
      )}
    </AnimatedRing>
  );
}
