import { useEffect } from 'react';
import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { GlassCard } from './GlassCard';

function Dot({ delay }: { delay: number }) {
  const opacity = useSharedValue(0.25);
  useEffect(() => {
    opacity.value = withDelay(
      delay,
      withRepeat(
        withSequence(withTiming(1, { duration: 300 }), withTiming(0.25, { duration: 300 })),
        -1,
      ),
    );
  }, [delay, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View
      style={[
        { width: 7, height: 7, borderRadius: 4, backgroundColor: '#e2e8f0', marginHorizontal: 3 },
        style,
      ]}
    />
  );
}

/**
 * Warm-up state shown while the camera device / pose landmarker spins up
 * — a glass card with pulsing dots instead of a frozen black box.
 */
export function PreparingCamera() {
  const { t } = useTranslation();
  return (
    <GlassCard
      testID="camera-preparing"
      style={{
        paddingHorizontal: 20,
        paddingVertical: 14,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <Text style={{ color: '#f1f5f9', fontSize: 15, fontWeight: '600' }}>
        {t('camera.preparing')}
      </Text>
      <Dot delay={0} />
      <Dot delay={150} />
      <Dot delay={300} />
    </GlassCard>
  );
}
