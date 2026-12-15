import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { GlassCard } from './GlassCard';

export interface RestBannerProps {
  /** 1-based set that just finished. */
  restSet: number;
  /** Total number of sets in the plan item. */
  totalSets: number;
  /** Milliseconds left in the advisory rest window. */
  remainingMs: number;
  /** Total rest window — the progress bar drains over this span. */
  totalMs: number;
  testID?: string;
}

/**
 * Between-sets rest banner: a slide-down glass card with a countdown
 * readout and a progress bar that shrinks as the rest window elapses.
 * Advisory only — the rep engine itself has no set concept.
 */
export function RestBanner({ restSet, totalSets, remainingMs, totalMs, testID }: RestBannerProps) {
  const { t } = useTranslation();
  const fraction = useSharedValue(totalMs > 0 ? Math.min(1, remainingMs / totalMs) : 0);

  useEffect(() => {
    fraction.value = withTiming(totalMs > 0 ? Math.min(1, Math.max(0, remainingMs / totalMs)) : 0, {
      duration: 240,
    });
  }, [remainingMs, totalMs, fraction]);

  const barStyle = useAnimatedStyle(() => ({
    width: `${Math.round(fraction.value * 100)}%`,
  }));

  // Mount slide-in (shared values — no layout-animation presets needed).
  const slide = useSharedValue(-18);
  const fade = useSharedValue(0);
  useEffect(() => {
    slide.value = withTiming(0, { duration: 220 });
    fade.value = withTiming(1, { duration: 220 });
  }, [slide, fade]);
  const enterStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slide.value }],
    opacity: fade.value,
  }));

  return (
    <Animated.View style={enterStyle} testID={testID}>
      <GlassCard
        backgroundColor="rgba(7,60,100,0.6)"
        style={{ paddingHorizontal: 18, paddingVertical: 12, alignItems: 'center' }}
      >
        <Text style={{ color: '#ffffff', fontSize: 15, fontWeight: '700', textAlign: 'center' }}>
          {t('engagement.setComplete', { set: restSet, sets: totalSets })}
        </Text>
        <Text style={{ color: '#e0f2fe', fontSize: 22, fontWeight: '800', marginTop: 2 }}>
          {t('engagement.restNow')} · {Math.ceil(remainingMs / 1000)}s
        </Text>
        <View
          style={{
            marginTop: 8,
            height: 5,
            width: 160,
            borderRadius: 3,
            backgroundColor: 'rgba(255,255,255,0.25)',
            overflow: 'hidden',
          }}
        >
          <Animated.View
            style={[{ height: '100%', borderRadius: 3, backgroundColor: '#7dd3fc' }, barStyle]}
          />
        </View>
      </GlassCard>
    </Animated.View>
  );
}
