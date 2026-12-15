import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { BadgeCard } from '../../components/guide/BadgeCard';
import { MessageView } from '../../components/MessageView';
import { Screen } from '../../components/Screen';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { useSessions } from '../../hooks/useSessions';
import { computeAchievements, unlockedCount } from '../../lib/achievements';
import { listPainEntries } from '../../lib/client';

/**
 * Achievements: a badge wall computed client-side from session history
 * and pain entries. Badges celebrate consistency and effort — they are
 * motivational only, never clinical measures.
 */
export default function AchievementsScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const sessions = useSessions({}, allowed);
  const pain = useQuery({
    queryKey: ['painEntries', 'self'],
    queryFn: () => listPainEntries(),
    enabled: allowed,
  });

  if (!allowed) return null;

  const loading = sessions.isLoading || pain.isLoading;
  const badges = computeAchievements(sessions.data ?? [], pain.data ?? []);
  const unlocked = unlockedCount(badges);

  return (
    <Screen>
      <View className="mt-4 flex-row items-center">
        <Text
          className="text-base font-semibold text-sky-700"
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="achievements-back"
        >
          {`‹ ${t('common.back')}`}
        </Text>
      </View>
      <Text className="mt-2 text-2xl font-bold text-slate-900">
        {t('guide.achievements.title')}
      </Text>
      <Text className="mt-1 text-sm text-slate-500">
        {t('guide.achievements.subtitle', { unlocked, total: badges.length })}
      </Text>

      {loading ? (
        <MessageView loading title={t('common.loading')} />
      ) : sessions.isError ? (
        <View className="mt-4 items-center">
          <Image
            source={require('../../../assets/empty/error.png')}
            className="h-36 w-36"
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void sessions.refetch();
              void pain.refetch();
            }}
          />
        </View>
      ) : (sessions.data ?? []).length === 0 ? (
        <View
          testID="achievements-empty"
          className="mt-4 items-center rounded-2xl border border-slate-200 bg-white px-6 py-8"
        >
          <Image
            source={require('../../../assets/empty/achievements.png')}
            className="h-40 w-40"
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
          <Text className="mt-4 text-center text-base font-semibold text-slate-900">
            {t('guide.achievements.emptyTitle')}
          </Text>
          <Text className="mt-1 text-center text-sm text-slate-600">
            {t('guide.achievements.emptyBody')}
          </Text>
        </View>
      ) : (
        <View testID="achievements-grid" className="mt-4 flex-row flex-wrap justify-between">
          {badges.map((badge) => (
            <View key={badge.id} className="mb-3 w-[48%]">
              <BadgeCard testID={`badge-${badge.id}`} badge={badge} />
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
