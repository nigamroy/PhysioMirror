import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { GlassCard } from './GlassCard';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

const RING_RADIUS = 26;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export interface RepCounterProps {
  /** Reps completed so far. */
  count: number;
  /** Session rep target (0 hides the ring fraction). */
  target: number;
  /** Chip label, e.g. t('exercise.repsLabel'). */
  label: string;
  /** "Larger text" preset — bumps the count ~1.25×. */
  largeText?: boolean;
  testID?: string;
}

/**
 * Rep counter chip for the camera screen: a glass card with a progress
 * ring that fills toward `target`, and a spring scale-pop on every rep
 * increment. Only `count` changes re-render this chip (discrete events),
 * never per-frame data.
 */
export function RepCounter({ count, target, label, largeText = false, testID }: RepCounterProps) {
  const scale = useSharedValue(1);
  const progress = useSharedValue(target > 0 ? Math.min(1, count / target) : 0);

  useEffect(() => {
    progress.value = withTiming(target > 0 ? Math.min(1, count / target) : 0, {
      duration: 250,
    });
    if (count > 0) {
      scale.value = withSequence(withTiming(1.22, { duration: 110 }), withSpring(1));
    }
  }, [count, target, progress, scale]);

  const popStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const ringProps = useAnimatedProps(() => ({
    strokeDashoffset: RING_CIRCUMFERENCE * (1 - progress.value),
  }));

  return (
    <GlassCard
      testID={testID}
      style={{ minWidth: 84, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center' }}
    >
      {/* Static label carries the count for screen readers; the spring-pop
          ring below is decorative and hidden so its per-rep animation never
          spams announcements. */}
      <Text
        accessibilityLabel={`${label}: ${count} / ${target}`}
        style={{
          color: 'rgba(226,232,240,0.75)',
          fontSize: largeText ? 13 : 10,
          fontWeight: '700',
          letterSpacing: 1,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[{ marginTop: 4, alignItems: 'center', justifyContent: 'center' }, popStyle]}
      >
        <Svg width={RING_RADIUS * 2 + 8} height={RING_RADIUS * 2 + 8}>
          <Circle
            cx={RING_RADIUS + 4}
            cy={RING_RADIUS + 4}
            r={RING_RADIUS}
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={4}
            fill="none"
          />
          <AnimatedCircle
            cx={RING_RADIUS + 4}
            cy={RING_RADIUS + 4}
            r={RING_RADIUS}
            stroke="#34d399"
            strokeWidth={4}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${RING_CIRCUMFERENCE} ${RING_CIRCUMFERENCE}`}
            animatedProps={ringProps}
            rotation={-90}
            origin={`${RING_RADIUS + 4}, ${RING_RADIUS + 4}`}
          />
        </Svg>
        <View style={{ position: 'absolute', alignItems: 'center' }}>
          <Text
            testID="rep-counter-value"
            style={{ color: '#ffffff', fontSize: largeText ? 23 : 18, fontWeight: '800' }}
          >
            {count}/{target}
          </Text>
        </View>
      </Animated.View>
    </GlassCard>
  );
}
