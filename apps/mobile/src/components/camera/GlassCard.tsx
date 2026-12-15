import { BlurView } from 'expo-blur';
import type { ReactNode } from 'react';
import {
  StyleSheet,
  View,
  type AccessibilityRole,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/**
 * Default translucent fallback used under (and instead of) the blur on
 * devices where the blur effect is unavailable — the panel stays readable
 * even when the native blur is a no-op.
 */
export const GLASS_FALLBACK_BG = 'rgba(10,15,25,0.55)';
export const GLASS_BORDER = 'rgba(255,255,255,0.18)';

export interface GlassCardProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Blur intensity 1–100 (default 35). */
  intensity?: number;
  /** Corner radius (default 18). */
  borderRadius?: number;
  /** Extra tint colour layered over the blur. */
  backgroundColor?: string;
  testID?: string;
  /** A11y passthrough to the shell view (alert roles / live regions). */
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  accessibilityLiveRegion?: 'none' | 'polite' | 'assertive';
}

/**
 * Glassmorphism container for the exercise camera screen: an expo-blur
 * `BlurView` (dark tint) wrapped in a rounded, hairline-bordered view. The
 * fallback background colour keeps the card legible on older Android
 * devices where the blur silently degrades.
 */
export function GlassCard({
  children,
  style,
  intensity = 35,
  borderRadius = 18,
  backgroundColor = GLASS_FALLBACK_BG,
  testID,
  accessibilityRole,
  accessibilityLabel,
  accessibilityLiveRegion,
}: GlassCardProps) {
  return (
    <View
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion={accessibilityLiveRegion}
      style={[styles.shell, { borderRadius, borderColor: GLASS_BORDER, backgroundColor }, style]}
    >
      <BlurView
        intensity={intensity}
        tint="dark"
        style={[StyleSheet.absoluteFill, { borderRadius }]}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: {
    overflow: 'hidden',
    borderWidth: 1,
  },
});
