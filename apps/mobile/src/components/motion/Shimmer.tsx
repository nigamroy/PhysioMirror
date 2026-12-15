import { useEffect } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

interface ShimmerProps {
  /** Block width — number px or percentage string (default '100%'). */
  width?: number | `${number}%`;
  /** Block height in px (default 16). */
  height?: number;
  /** Corner radius (default 8). */
  borderRadius?: number;
  /** Sweep duration in ms (default 1200). */
  duration?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
}

const BASE_COLOR = '#e2e8f0'; // slate-200

/**
 * Skeleton placeholder block: a slate block with a diagonal highlight
 * sweeping left→right on a loop. Pure Reanimated — no extra deps. Compose
 * several to mock card/row layouts while data loads.
 */
export function Shimmer({
  width = '100%',
  height = 16,
  borderRadius = 8,
  duration = 1200,
  style,
  className,
  testID,
}: ShimmerProps) {
  const sweep = useSharedValue(0);

  useEffect(() => {
    sweep.value = withRepeat(
      withTiming(1, { duration, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
    return () => {
      sweep.value = 0;
    };
  }, [sweep, duration]);

  const highlightStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -60 + sweep.value * 260 }, { skewX: '-20deg' }],
  }));

  return (
    <View
      testID={testID}
      className={className}
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: BASE_COLOR,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <Animated.View
        style={[
          {
            position: 'absolute',
            top: -height / 2,
            bottom: -height / 2,
            width: 60,
            backgroundColor: 'rgba(255,255,255,0.65)',
          },
          highlightStyle,
        ]}
      />
    </View>
  );
}

/**
 * Convenience preset: a white card-shaped skeleton (rounded-xl, padded)
 * with a title line and two body lines — matches the app's card styling.
 */
export function ShimmerCard({ testID, className }: { testID?: string; className?: string }) {
  return (
    <View
      testID={testID}
      className={`rounded-xl border border-slate-200 bg-white p-4 ${className ?? ''}`}
    >
      <Shimmer height={18} width="55%" />
      <Shimmer height={13} width="85%" style={{ marginTop: 10 }} />
      <Shimmer height={13} width="65%" style={{ marginTop: 6 }} />
    </View>
  );
}

/**
 * Convenience preset: a slim row-shaped skeleton (title + subtitle) used
 * for list loading states.
 */
export function ShimmerRow({ testID, className }: { testID?: string; className?: string }) {
  return (
    <View
      testID={testID}
      className={`rounded-xl border border-slate-200 bg-white px-4 py-3 ${className ?? ''}`}
    >
      <Shimmer height={15} width="60%" />
      <Shimmer height={12} width="40%" style={{ marginTop: 8 }} />
    </View>
  );
}
