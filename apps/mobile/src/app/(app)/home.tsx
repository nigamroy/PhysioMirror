import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Svg, { Path } from 'react-native-svg';

import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { MessageView } from '../../components/MessageView';
import { PlanItemCard } from '../../components/PlanItemCard';
import { Screen } from '../../components/Screen';
import { StreakCard } from '../../components/StreakCard';
import { SyncBadge } from '../../components/SyncBadge';
import { useAuth } from '../../context/AuthContext';
import { useActivePlan } from '../../hooks/useActivePlan';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { useSessions } from '../../hooks/useSessions';
import { exerciseNameFor, useTemplates } from '../../hooks/useTemplates';
import { computeAchievements, unlockedCount } from '../../lib/achievements';
import { listNudges, listPainEntries } from '../../lib/client';
import { hasSeenOnboarding } from '../../lib/onboarding';
import { applyReminderSchedule } from '../../lib/reminderPrefs';
import { computeStreak, planDoneForToday, weeklyAdherence } from '../../lib/streaks';

/**
 * First-launch onboarding redirect: the AsyncStorage flag is checked once
 * per app session (module scope), so remounting home doesn't re-push the
 * pager after the patient has already dismissed it this session.
 */
let onboardingChecked = false;

/** Patient home — today's exercises from GET /plans/active. */
export default function PatientHome() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const { user } = useAuth();
  const plan = useActivePlan();
  const templates = useTemplates();
  const sessions = useSessions({}, allowed);
  const pain = useQuery({
    queryKey: ['painEntries', 'self'],
    queryFn: () => listPainEntries(),
    enabled: allowed,
  });
  // Unread-nudge badge on the header bell — refreshed roughly once a minute.
  const unreadNudges = useQuery({
    queryKey: ['nudges', 'unread'],
    queryFn: () => listNudges({ unreadOnly: true }),
    enabled: allowed,
    refetchInterval: 60_000,
  });
  const unreadCount = (unreadNudges.data ?? []).length;

  // Keep daily reminders in step with the plan's frequency_per_day.
  const planData = plan.data;
  useEffect(() => {
    if (planData !== undefined) void applyReminderSchedule(planData);
  }, [planData]);

  // First launch: show the onboarding pager once (per session check +
  // persisted flag). Patients can replay it anytime via 'How it works'.
  useEffect(() => {
    if (!allowed || onboardingChecked) return;
    onboardingChecked = true;
    void hasSeenOnboarding().then((seen) => {
      if (!seen) router.push('/onboarding');
    });
  }, [allowed]);

  if (!allowed) return null;

  const templateName = (templateId: string) =>
    exerciseNameFor(
      templates.data?.find((tpl) => tpl.id === templateId),
      t,
    );

  const weekStats = weeklyAdherence(sessions.data ?? [], plan.data);
  const allDoneToday = planDoneForToday(plan.data, sessions.data ?? []);
  const badges = computeAchievements(sessions.data ?? [], pain.data ?? []);

  return (
    <Screen>
      <View className="mt-2 flex-row items-start justify-between">
        <View className="flex-1">
          <Text className="text-2xl font-bold text-slate-900">{t('home.title')}</Text>
          {plan.data ? (
            <Text className="mt-1 text-sm text-slate-500">
              {plan.data.end_date
                ? t('home.planWindow', {
                    start: plan.data.start_date,
                    end: plan.data.end_date,
                  })
                : t('home.planWindowOpen', { start: plan.data.start_date })}
            </Text>
          ) : null}
        </View>
        <View className="flex-row items-center">
          {/* nudge inbox — bell with an unread-count badge */}
          <Pressable
            testID="home-nudges"
            accessibilityRole="button"
            accessibilityLabel={t('nudges.title')}
            onPress={() => router.push('/notifications')}
            className="min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 py-2"
          >
            <View>
              <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M15 17h5l-1.4-1.4a2 2 0 0 1-.6-1.4V11a6 6 0 1 0-12 0v3.2a2 2 0 0 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1m6 0H9"
                  stroke="#0369a1"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </Svg>
              {unreadCount > 0 ? (
                <View
                  testID="nudge-badge"
                  className="absolute -right-2 -top-2 min-w-[18px] items-center rounded-full bg-red-600 px-1"
                >
                  <Text className="text-[10px] font-bold text-white">{unreadCount}</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
          <Pressable
            testID="home-progress"
            accessibilityRole="button"
            onPress={() => router.push('/progress')}
            className="rounded-lg px-3 py-2"
          >
            <Text className="text-base font-medium text-sky-700">{t('progress.title')}</Text>
          </Pressable>
          <Pressable
            testID="home-settings"
            accessibilityRole="button"
            onPress={() => router.push('/settings')}
            className="rounded-lg px-3 py-2"
          >
            <Text className="text-base font-medium text-sky-700">{t('common.settings')}</Text>
          </Pressable>
        </View>
      </View>

      <SyncBadge />

      {/* streak + this-week adherence (tap → progress) */}
      <View className="mt-4">
        {sessions.isLoading ? (
          <View className="rounded-xl border border-slate-200 bg-white px-4 py-4">
            <MessageView loading />
          </View>
        ) : sessions.isError ? (
          <View className="rounded-xl border border-slate-200 bg-white px-4 py-2">
            <MessageView
              title={t('common.error')}
              retryLabel={t('common.retry')}
              onRetry={() => {
                void sessions.refetch();
              }}
            />
          </View>
        ) : (
          <StreakCard
            testID="streak-card"
            streakDays={computeStreak(sessions.data ?? [])}
            completed={weekStats.completed}
            scheduled={weekStats.scheduled}
            onPress={() => router.push('/progress')}
          />
        )}
      </View>

      <Pressable
        testID="home-history"
        accessibilityRole="button"
        onPress={() => router.push('/history')}
        className="mt-3 flex-row items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
      >
        <Text className="text-base font-semibold text-slate-900">
          {t('engagement.historyTitle')}
        </Text>
        <Text className="text-base font-medium text-sky-700">{t('engagement.viewAll')}</Text>
      </Pressable>

      {/* Getting started: onboarding replay + camera-setup checklist. */}
      <View
        testID="guide-card"
        className="mt-3 rounded-xl border border-slate-200 bg-white px-4 py-3"
      >
        <Text className="text-base font-semibold text-slate-900">{t('guide.home.title')}</Text>
        <Text className="mt-0.5 text-sm text-slate-600">{t('guide.home.body')}</Text>
        <View className="mt-1 flex-row">
          <Pressable
            testID="home-onboarding"
            accessibilityRole="button"
            onPress={() => router.push('/onboarding')}
            className="rounded-lg py-2 pr-4"
          >
            <Text className="text-base font-medium text-sky-700">{t('guide.home.howItWorks')}</Text>
          </Pressable>
          <Pressable
            testID="home-setup"
            accessibilityRole="button"
            onPress={() => router.push('/camera-setup')}
            className="rounded-lg px-4 py-2"
          >
            <Text className="text-base font-medium text-sky-700">{t('guide.home.setupGuide')}</Text>
          </Pressable>
        </View>
      </View>

      <Pressable
        testID="home-library"
        accessibilityRole="button"
        onPress={() => router.push('/library')}
        className="mt-3 flex-row items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
      >
        <Text className="text-base font-semibold text-slate-900">{t('guide.library.title')}</Text>
        <Text className="text-base font-medium text-sky-700">{t('engagement.viewAll')}</Text>
      </Pressable>

      <Pressable
        testID="home-achievements"
        accessibilityRole="button"
        onPress={() => router.push('/achievements')}
        className="mt-3 flex-row items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
      >
        <View>
          <Text className="text-base font-semibold text-slate-900">
            {t('guide.achievements.title')}
          </Text>
          <Text className="mt-0.5 text-xs text-slate-500">
            {t('guide.achievements.subtitle', {
              unlocked: unlockedCount(badges),
              total: badges.length,
            })}
          </Text>
        </View>
        <Text className="text-base font-medium text-sky-700">{t('engagement.viewAll')}</Text>
      </Pressable>

      <View className="mt-4">
        {plan.isLoading || templates.isLoading ? (
          <MessageView loading title={t('common.loading')} />
        ) : plan.isError ? (
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void plan.refetch();
            }}
          />
        ) : !plan.data || plan.data.items.length === 0 ? (
          <MessageView
            body={user?.user.role === 'self_user' ? t('home.noPlanSelf') : t('home.noPlan')}
          />
        ) : allDoneToday ? (
          <View
            testID="done-for-day"
            className="items-center rounded-2xl border border-slate-200 bg-white px-6 py-8"
          >
            <Image
              source={require('../../../assets/empty/done.png')}
              className="h-40 w-40"
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
            <Text className="mt-4 text-center text-xl font-bold text-slate-900">
              {t('engagement.doneForDayTitle')}
            </Text>
            <Text className="mt-1 text-center text-base text-slate-600">
              {t('engagement.doneForDayBody')}
            </Text>
          </View>
        ) : (
          plan.data.items.map((item) => (
            <PlanItemCard
              key={item.id}
              item={item}
              name={templateName(item.exercise_template_id)}
              onPress={() => router.push(`/plan/${item.id}`)}
            />
          ))
        )}
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
