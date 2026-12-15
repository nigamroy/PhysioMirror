import { Children, isValidElement, useEffect, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';

interface FadeInViewProps {
  children?: ReactNode;
  /** Base delay before the entrance starts, in ms (default 0). */
  delay?: number;
  /** Entrance duration in ms (default 280). */
  duration?: number;
  /**
   * Stagger index for list usage — adds `index * stagger` to the delay so
   * items cascade in. Defaults to 0.
   */
  index?: number;
  /** Per-index stagger step in ms (default 60). */
  stagger?: number;
  /** Translate distance in px the view rises from (default 12). */
  distance?: number;
  style?: StyleProp<ViewStyle>;
  className?: string;
  testID?: string;
}

/**
 * Entrance animation wrapper: fades in while translating up `distance` px.
 * Use `index` for staggered lists (`<FadeInView index={i}>`) or the
 * `StaggeredList` helper below.
 */
export function FadeInView({
  children,
  delay = 0,
  duration = 280,
  index = 0,
  stagger = 60,
  distance = 12,
  style,
  className,
  testID,
}: FadeInViewProps) {
  const progress = useSharedValue(0);
  const totalDelay = delay + index * stagger;

  useEffect(() => {
    progress.value = withDelay(totalDelay, withTiming(1, { duration }));
  }, [progress, totalDelay, duration]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * distance }],
  }));

  return (
    <Animated.View testID={testID} className={className} style={[animatedStyle, style]}>
      {children}
    </Animated.View>
  );
}

interface StaggeredListProps {
  children?: ReactNode;
  /** Delay before the first item animates, in ms (default 0). */
  delay?: number;
  /** Per-item stagger step in ms (default 60). */
  stagger?: number;
  /** Entrance duration per item in ms (default 280). */
  duration?: number;
  /** Translate distance in px per item (default 12). */
  distance?: number;
  className?: string;
  testID?: string;
}

/**
 * Wraps each child in a FadeInView with an incrementing stagger index.
 * Non-element children (strings/null) pass through unwrapped.
 */
export function StaggeredList({
  children,
  delay = 0,
  stagger = 60,
  duration = 280,
  distance = 12,
  className,
  testID,
}: StaggeredListProps) {
  return (
    <Animated.View testID={testID} className={className}>
      {Children.map(children, (child, i) =>
        isValidElement(child) ? (
          <FadeInView
            key={child.key ?? i}
            index={i}
            delay={delay}
            stagger={stagger}
            duration={duration}
            distance={distance}
          >
            {child}
          </FadeInView>
        ) : (
          child
        ),
      )}
    </Animated.View>
  );
}
