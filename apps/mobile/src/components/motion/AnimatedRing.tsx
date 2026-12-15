import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

interface AnimatedRingProps {
  /** Completion percentage; clamped to [0, 100] for the arc. */
  pct: number;
  /** Outer diameter in px (default 64). */
  size?: number;
  strokeWidth?: number;
  trackColor?: string;
  progressColor?: string;
  /** Arc animation duration in ms (default 700). */
  duration?: number;
  /** Delay before the arc animates in, in ms (default 0). */
  delay?: number;
  /** When false the arc renders statically at `pct` (default true). */
  animated?: boolean;
  /** Optional centered content (e.g. an AnimatedNumber). */
  children?: ReactNode;
  testID?: string;
}

const TRACK_COLOR = '#e2e8f0'; // slate-200
const PROGRESS_COLOR = '#0369a1'; // sky-700

/**
 * Circular progress ring on react-native-svg. The progress arc draws on
 * with a timed stroke-dashoffset animation when `pct` changes. Center
 * content is overlaid absolutely.
 */
export function AnimatedRing({
  pct,
  size = 64,
  strokeWidth = 7,
  trackColor = TRACK_COLOR,
  progressColor = PROGRESS_COLOR,
  duration = 700,
  delay = 0,
  animated = true,
  children,
  testID,
}: AnimatedRingProps) {
  const clamped = Math.min(100, Math.max(0, pct));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const center = size / 2;

  const progress = useSharedValue(animated ? 0 : clamped / 100);

  useEffect(() => {
    progress.value = withDelay(
      delay,
      withTiming(clamped / 100, { duration: animated ? duration : 0 }),
    );
  }, [progress, clamped, delay, duration, animated]);

  const animatedProps = useAnimatedProps(() => ({
    strokeDashoffset: circumference * (1 - progress.value),
  }));

  return (
    <View testID={testID} style={{ width: size, height: size }} className="items-center">
      <Svg width={size} height={size}>
        {/* track */}
        <Circle
          cx={center}
          cy={center}
          r={radius}
          stroke={trackColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {/* progress arc — starts at 12 o'clock */}
        <AnimatedCircle
          cx={center}
          cy={center}
          r={radius}
          stroke={progressColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          rotation={-90}
          origin={`${center}, ${center}`}
          animatedProps={animatedProps}
        />
      </Svg>
      {children ? (
        <View className="absolute inset-0 items-center justify-center">{children}</View>
      ) : null}
    </View>
  );
}
