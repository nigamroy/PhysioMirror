import type { ComponentProps, ReactNode } from 'react';
import { Pressable, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { selectionChanged, tapLight } from '../../lib/haptics';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

type PressableProps = ComponentProps<typeof Pressable>;

export type PressableHaptic = boolean | 'light' | 'selection';

interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children' | 'ref'> {
  children?: ReactNode;
  /**
   * Static style prop (object/array). Pressable's function-form style is
   * not supported — the animated scale transform must sit in the style
   * array for Reanimated to wire it up.
   */
  style?: StyleProp<ViewStyle>;
  /** NativeWind class string, forwarded to Pressable. */
  className?: string;
  /**
   * Haptic on press: true/'light' → light impact, 'selection' → selection
   * tick, false/undefined → silent (default false).
   */
  haptic?: PressableHaptic;
  /** Scale factor while pressed (default 0.96). */
  scaleTo?: number;
}

function fireHaptic(haptic: PressableHaptic | undefined): void {
  if (haptic === 'selection') {
    selectionChanged();
  } else if (haptic) {
    tapLight();
  }
}

/**
 * Drop-in Pressable replacement that springs down to `scaleTo` on press-in
 * and back to 1 on press-out. API-compatible with Pressable (testID,
 * accessibilityRole/State, className, style, disabled, onPress…) plus an
 * optional haptic tick.
 */
export function PressableScale({
  children,
  style,
  className,
  haptic = false,
  scaleTo = 0.96,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: PressableScaleProps) {
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      {...rest}
      disabled={disabled}
      className={className}
      onPressIn={(event) => {
        // eslint-disable-next-line react-hooks/immutability -- shared values are mutated by design
        scale.value = withTiming(scaleTo, { duration: 90 });
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        // eslint-disable-next-line react-hooks/immutability -- shared values are mutated by design
        scale.value = withSpring(1, { damping: 14, stiffness: 220 });
        onPressOut?.(event);
      }}
      onPress={(event) => {
        fireHaptic(haptic);
        onPress?.(event);
      }}
      style={[animatedStyle, style]}
    >
      {children}
    </AnimatedPressable>
  );
}
