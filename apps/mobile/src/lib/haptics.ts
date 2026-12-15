import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

/**
 * Tiny wrapper over expo-haptics. Every helper is a safe no-op on web and
 * on devices/runtimes where the native haptics module is unavailable or
 * the call rejects — haptics must never crash a screen.
 */
const supported = Platform.OS === 'ios' || Platform.OS === 'android';

function fire(trigger: () => Promise<void>): void {
  if (!supported) return;
  try {
    void Promise.resolve(trigger()).catch(() => {
      /* haptics are best-effort */
    });
  } catch {
    /* native module missing (e.g. unsupported device) — ignore */
  }
}

/** Light impact — button taps, list rows, card presses. */
export function tapLight(): void {
  fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

/** Selection tick — toggles, segmented pickers, checkboxes. */
export function selectionChanged(): void {
  fire(() => Haptics.selectionAsync());
}

/** Success notification — saves, completed actions. */
export function success(): void {
  fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
}

/** Warning notification — destructive or attention-worthy actions. */
export function warning(): void {
  fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
}
