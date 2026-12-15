import { useEffect } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { GlassCard } from './GlassCard';

export interface EscalationCardProps {
  /** "Pause session" — pauses coaching so the patient can rest/watch the demo. */
  onPause: () => void;
  /** "Keep going" — dismisses the suggestion; the session continues. */
  onContinue: () => void;
  /** "Larger text" preset — ~1.25× copy + 48px buttons. */
  largeText?: boolean;
  testID?: string;
}

/**
 * Pause suggestion shown when the cue arbiter escalates (P1-T5): after
 * `maxCorrectionsPerRep` cues in one rep the patient likely needs the demo,
 * not a fourth correction. Dismissible and non-blocking — the session keeps
 * running underneath until the patient chooses.
 */
export function EscalationCard({
  onPause,
  onContinue,
  largeText = false,
  testID,
}: EscalationCardProps) {
  const { t } = useTranslation();
  const fade = useSharedValue(0);

  useEffect(() => {
    fade.value = withTiming(1, { duration: 220 });
  }, [fade]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  return (
    <Animated.View
      pointerEvents="box-none"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        {
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          alignItems: 'center',
          justifyContent: 'center',
          paddingHorizontal: 28,
        },
        fadeStyle,
      ]}
    >
      <GlassCard
        testID={testID ?? 'escalation-card'}
        style={{ width: '100%', maxWidth: 340, paddingHorizontal: 20, paddingVertical: 18 }}
      >
        {/* Title + body read as one announcement; the buttons stay separate. */}
        <View accessible accessibilityLabel={`${t('escalation.title')}. ${t('escalation.body')}`}>
          <Text style={{ color: '#ffffff', fontSize: largeText ? 21 : 17, fontWeight: '800' }}>
            {t('escalation.title')}
          </Text>
          <Text
            style={{
              color: 'rgba(226,232,240,0.85)',
              fontSize: largeText ? 18 : 14,
              marginTop: 6,
              lineHeight: largeText ? 25 : 20,
            }}
          >
            {t('escalation.body')}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
          <Pressable
            testID="escalation-pause"
            accessibilityRole="button"
            onPress={onPause}
            style={{
              flex: 1,
              minHeight: largeText ? 52 : 44,
              borderRadius: 12,
              backgroundColor: '#0369a1',
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ color: '#ffffff', fontSize: largeText ? 17 : 14, fontWeight: '700' }}>
              {t('escalation.pause')}
            </Text>
          </Pressable>
          <Pressable
            testID="escalation-continue"
            accessibilityRole="button"
            onPress={onContinue}
            style={{
              flex: 1,
              minHeight: largeText ? 52 : 44,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: 'rgba(255,255,255,0.3)',
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 12,
            }}
          >
            <Text style={{ color: '#e2e8f0', fontSize: largeText ? 17 : 14, fontWeight: '600' }}>
              {t('escalation.continue')}
            </Text>
          </Pressable>
        </View>
      </GlassCard>
    </Animated.View>
  );
}
