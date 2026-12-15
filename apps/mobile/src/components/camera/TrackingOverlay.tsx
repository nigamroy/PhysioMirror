import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { CameraView, TrackingState } from '@physiomirror/exercise-engine';

import { GlassCard } from './GlassCard';

export interface TrackingOverlayProps {
  /** Gate state from the session tick. */
  state: TrackingState;
  /** Camera view the exercise expects — picks the view-mismatch hint. */
  cameraView?: CameraView;
  testID?: string;
}

/**
 * Tracking-quality surface (P1-T2):
 * - `lost` / `view_mismatch`: full-width overlay telling the patient how to
 *   recover — scoring, cues and voice are suspended while this shows.
 * - `grace`: a small "signal weak" chip — feedback continues underneath.
 * - `tracking`: renders nothing.
 */
export function TrackingOverlay({ state, cameraView = 'side', testID }: TrackingOverlayProps) {
  const { t } = useTranslation();
  const fade = useSharedValue(0);

  useEffect(() => {
    fade.value = withTiming(1, { duration: 200 });
  }, [fade]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  if (state === 'tracking') return null;

  if (state === 'grace') {
    return (
      <Animated.View style={fadeStyle}>
        <GlassCard
          testID={testID ?? 'tracking-grace'}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityLabel={t('tracking.grace')}
          backgroundColor="rgba(120,53,15,0.55)"
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            flexDirection: 'row',
            alignItems: 'center',
          }}
        >
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: '#fbbf24',
              marginRight: 8,
            }}
          />
          <Text style={{ color: '#fde68a', fontSize: 12, fontWeight: '600' }}>
            {t('tracking.grace')}
          </Text>
        </GlassCard>
      </Animated.View>
    );
  }

  const titleKey = state === 'view_mismatch' ? 'tracking.viewMismatchTitle' : 'tracking.lostTitle';
  const body =
    state === 'view_mismatch'
      ? t(cameraView === 'side' ? 'positioning.turn_sideways' : 'positioning.face_camera')
      : t('tracking.lostBody');

  return (
    <Animated.View
      testID={testID ?? 'tracking-lost'}
      pointerEvents="none"
      // Tracking-lost is a state the patient must hear about — announce it.
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      accessibilityLabel={`${t(titleKey)}. ${body}`}
      style={[
        {
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(2,6,23,0.6)',
          paddingHorizontal: 28,
        },
        fadeStyle,
      ]}
    >
      <GlassCard style={{ paddingHorizontal: 22, paddingVertical: 18, alignItems: 'center' }}>
        <Text
          style={{
            color: '#ffffff',
            fontSize: 19,
            fontWeight: '800',
            textAlign: 'center',
          }}
        >
          {t(titleKey)}
        </Text>
        <Text
          style={{
            color: 'rgba(226,232,240,0.85)',
            fontSize: 14,
            textAlign: 'center',
            marginTop: 8,
          }}
        >
          {body}
        </Text>
      </GlassCard>
    </Animated.View>
  );
}
