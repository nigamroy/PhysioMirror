import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import {
  runOnJS,
  useAnimatedReaction,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

interface AnimatedNumberProps {
  /** Target value to count to. */
  value: number;
  /** Start value for the count-up (default 0). */
  from?: number;
  /** Count-up duration in ms (default 800). */
  duration?: number;
  /** Delay before counting starts, in ms (default 0). */
  delay?: number;
  /** Decimal places to render (default 0). */
  decimals?: number;
  /** Custom formatter; overrides `decimals`. */
  format?: (n: number) => string;
  /** When false renders the target immediately (default true). */
  animated?: boolean;
  className?: string;
  testID?: string;
}

/**
 * Numeric readout that counts up to `value` on mount and on change. The
 * counting runs on the UI thread and reports raw numbers back via
 * runOnJS; formatting always happens on the RN side — calling a plain JS
 * closure (e.g. `format`) synchronously inside the worklet reaction is a
 * remote-function call that crashes the UI runtime in release builds.
 * Without a Reanimated runtime (e.g. jest) it renders `value`.
 */
export function AnimatedNumber({
  value,
  from = 0,
  duration = 800,
  delay = 0,
  decimals = 0,
  format,
  animated = true,
  className,
  testID,
}: AnimatedNumberProps) {
  const formatValue = (n: number) => (format ? format(n) : n.toFixed(decimals));
  // State holds the *target* initially so non-reanimated runtimes (jest)
  // always show the final number; the reaction below drives it on-device.
  const [display, setDisplay] = useState(value);
  const progress = useSharedValue(animated ? from : value);

  // Non-animated mode renders `value` directly, but keep `display` synced
  // so toggling `animated` back on never flashes a stale number. Adjusting
  // state during render (not in an effect) is the sanctioned pattern.
  const [lastStatic, setLastStatic] = useState(value);
  if (!animated && lastStatic !== value) {
    setLastStatic(value);
    setDisplay(value);
  }

  useEffect(() => {
    progress.value = animated ? withDelay(delay, withTiming(value, { duration })) : value;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, from, duration, delay, animated]);

  useAnimatedReaction(
    () => progress.value,
    (current, previous) => {
      'worklet';
      if (previous === null || Math.abs(current - previous) > 1e-6) {
        runOnJS(setDisplay)(current);
      }
    },
  );

  return (
    <Text testID={testID} className={className}>
      {formatValue(animated ? display : value)}
    </Text>
  );
}
