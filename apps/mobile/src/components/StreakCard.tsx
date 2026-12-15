import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AdherenceRing } from './AdherenceRing';
import { FadeInView } from './motion/FadeInView';
import { PressableScale } from './motion/PressableScale';

interface StreakCardProps {
  /** Consecutive days with at least one completed session. */
  streakDays: number;
  /** Sessions completed this week (Mon → today). */
  completed: number;
  /** Sessions the plan schedules this week (Mon → today). */
  scheduled: number;
  /** Optional tap target (e.g. navigate to /progress). */
  onPress?: () => void;
  testID?: string;
}

/**
 * Engagement summary card: current day streak plus this-week adherence
 * (completed vs scheduled sessions) with a small progress ring.
 */
export function StreakCard({ streakDays, completed, scheduled, onPress, testID }: StreakCardProps) {
  const { t } = useTranslation();
  const pct = scheduled > 0 ? (100 * completed) / scheduled : 0;

  const body = (
    <View className="flex-row items-center justify-between">
      <View className="flex-1">
        <Text className="text-xs font-semibold uppercase text-slate-500">
          {t('engagement.streakTitle')}
        </Text>
        <Text className="mt-1 text-2xl font-bold text-slate-900">
          {streakDays > 0
            ? t('engagement.streakDays', { count: streakDays })
            : t('engagement.streakStart')}
        </Text>
        <Text className="mt-1 text-sm text-slate-600">
          {t('engagement.weekSessions', { done: completed, planned: scheduled })}
        </Text>
      </View>
      <AdherenceRing pct={pct} size={64} />
    </View>
  );

  const cardClass = 'rounded-xl border border-slate-200 bg-white px-4 py-4 shadow-sm';

  if (!onPress) {
    return (
      <FadeInView>
        <View testID={testID} className={cardClass}>
          {body}
        </View>
      </FadeInView>
    );
  }
  return (
    <FadeInView>
      <PressableScale
        testID={testID}
        accessibilityRole="button"
        onPress={onPress}
        haptic="light"
        scaleTo={0.98}
        className={cardClass}
      >
        {body}
      </PressableScale>
    </FadeInView>
  );
}
