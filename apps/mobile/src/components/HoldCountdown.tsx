import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { FadeInView } from './motion/FadeInView';

interface HoldCountdownProps {
  /** Milliseconds left in the hold (clamped at 0 for display). */
  remainingMs: number;
  /** Total hold duration in ms — used for the progress bar. */
  totalMs: number;
  testID?: string;
}

/**
 * Prominent hold-position countdown shown while the rep state machine is in
 * `holding`: big seconds-remaining readout plus a draining progress bar.
 */
export function HoldCountdown({ remainingMs, totalMs, testID }: HoldCountdownProps) {
  const { t } = useTranslation();
  const clamped = Math.max(0, remainingMs);
  const seconds = Math.ceil(clamped / 1000);
  const fraction = totalMs > 0 ? Math.min(1, Math.max(0, clamped / totalMs)) : 0;

  return (
    <FadeInView distance={6} duration={200}>
      {/* One accessible element with a static label — a live region would
          announce every animated second as it ticks. */}
      <View
        testID={testID}
        className="items-center rounded-xl bg-amber-500/95 px-6 py-3"
        accessible
        accessibilityRole="timer"
        accessibilityLabel={`${t('engagement.hold')} ${seconds} ${t('plan.secondsUnit')}`}
      >
        <Text className="text-xs font-semibold uppercase tracking-wide text-amber-100">
          {t('engagement.hold')}
        </Text>
        <Text className="text-4xl font-bold text-white">{seconds}</Text>
        <View className="mt-2 h-1.5 w-28 overflow-hidden rounded-full bg-amber-300">
          <View
            className="h-full rounded-full bg-white"
            style={{ width: `${Math.round(fraction * 100)}%` }}
          />
        </View>
      </View>
    </FadeInView>
  );
}
