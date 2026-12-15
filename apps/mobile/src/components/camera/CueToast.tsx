import { useEffect } from 'react';
import { Text } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { GlassCard } from './GlassCard';

export type CueTone = 'safety' | 'form' | 'info';

const TONE_BG: Record<CueTone, string> = {
  safety: 'rgba(153,27,27,0.72)',
  form: 'rgba(146,64,14,0.72)',
  info: 'rgba(12,74,110,0.72)',
};

export interface CueToastProps {
  /** Resolved message text (already translated). */
  text: string;
  tone?: CueTone;
  /** "Larger text" preset — bumps the cue line ~1.25×. */
  largeText?: boolean;
  testID?: string;
}

/**
 * Slide-down glass toast for coaching cues on the camera screen. Mount it
 * keyed by a monotonically increasing banner key so each new cue replays
 * the mount animation; the parent controls how long it stays mounted
 * (auto-hide timer). Uses a mount-time shared-value animation rather than
 * layout presets so it stays test-friendly.
 */
export function CueToast({ text, tone = 'info', largeText = false, testID }: CueToastProps) {
  const slide = useSharedValue(-14);
  const fade = useSharedValue(0);

  useEffect(() => {
    slide.value = withTiming(0, { duration: 200 });
    fade.value = withTiming(1, { duration: 200 });
  }, [slide, fade]);

  const enterStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slide.value }],
    opacity: fade.value,
  }));

  return (
    <Animated.View style={enterStyle}>
      <GlassCard
        testID={testID}
        // Cue text announces itself; the tone colour is redundant with the
        // message wording (never the only encoder of severity).
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={text}
        backgroundColor={TONE_BG[tone]}
        style={{ paddingHorizontal: 16, paddingVertical: 10 }}
      >
        <Text
          style={{
            color: '#ffffff',
            fontSize: largeText ? 19 : 15,
            fontWeight: '700',
            textAlign: 'center',
          }}
        >
          {text}
        </Text>
      </GlassCard>
    </Animated.View>
  );
}
