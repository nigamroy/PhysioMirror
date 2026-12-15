import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { BadgeProgress } from '../../lib/achievements';

interface BadgeCardProps {
  badge: BadgeProgress;
  testID?: string;
}

/** Parse an ISO timestamp or bare yyyy-mm-dd into a safe local Date. */
function earnedDate(earnedAt: string): Date {
  // Bare day strings parse as UTC midnight; pin to local noon instead.
  return new Date(earnedAt.length === 10 ? `${earnedAt}T12:00:00` : earnedAt);
}

/**
 * One achievement tile. Unlocked badges show the earned date; locked ones
 * are dimmed with a 'Locked' label and a progress fraction / fill bar.
 */
export function BadgeCard({ badge, testID }: BadgeCardProps) {
  const { t } = useTranslation();
  const pct = Math.round(Math.min(badge.progress, 1) * 100);

  return (
    <View
      testID={testID}
      className={`w-full rounded-xl border px-4 py-4 ${
        badge.unlocked ? 'border-sky-200 bg-sky-50' : 'border-slate-200 bg-white opacity-60'
      }`}
    >
      <Text className={`text-base font-bold ${badge.unlocked ? 'text-sky-900' : 'text-slate-800'}`}>
        {t(`guide.badges.${badge.id}.title`)}
      </Text>
      <Text className="mt-1 text-xs leading-4 text-slate-600">
        {t(`guide.badges.${badge.id}.body`)}
      </Text>

      {badge.unlocked ? (
        badge.earnedAt ? (
          <Text className="mt-3 text-xs font-medium text-sky-800">
            {t('guide.achievements.earnedOn', {
              date: earnedDate(badge.earnedAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
              }),
            })}
          </Text>
        ) : null
      ) : (
        <View className="mt-3">
          <View className="h-1.5 overflow-hidden rounded-full bg-slate-200">
            <View className="h-1.5 rounded-full bg-sky-600" style={{ width: `${pct}%` }} />
          </View>
          <View className="mt-2 flex-row items-center justify-between gap-2">
            <Text className="flex-1 text-xs font-medium text-slate-500">
              {t('guide.achievements.progress', {
                current: badge.current,
                target: badge.target,
              })}
            </Text>
            <Text className="text-xs font-semibold uppercase text-slate-400">
              {t('guide.achievements.locked')}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
