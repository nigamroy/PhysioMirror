import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import type { TFunction } from 'i18next';
import { Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { MessageView } from '../../components/MessageView';
import { FadeInView } from '../../components/motion/FadeInView';
import { PressableScale } from '../../components/motion/PressableScale';
import { ShimmerRow } from '../../components/motion/Shimmer';
import { Screen } from '../../components/Screen';
import { SyncBadge } from '../../components/SyncBadge';
import { useAuth } from '../../context/AuthContext';
import { useActivePlan } from '../../hooks/useActivePlan';
import { isSelfDataRole, useRoleGuard } from '../../hooks/useRoleGuard';
import { useSessions } from '../../hooks/useSessions';
import { exerciseNameFor, useTemplates } from '../../hooks/useTemplates';
import {
  listPainEntries,
  type PainEntryOut,
  type PlanItemOut,
  type SessionOut,
} from '../../lib/client';
import { groupSessionsByDay, isoDay } from '../../lib/streaks';

function numberField(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' ? value : null;
}

/** Pain before→after for one session, when both/either entry exists. */
function painText(
  entries: PainEntryOut[] | undefined,
  sessionId: string,
  t: TFunction,
): string | null {
  const linked = entries?.filter((e) => e.session_id === sessionId) ?? [];
  const before = linked.find((e) => e.timing === 'before');
  const after = linked.find((e) => e.timing === 'after');
  if (!before && !after) return null;
  const change = t('engagement.painChange', {
    before: before?.score ?? '–',
    after: after?.score ?? '–',
  });
  // Tag the body region when either entry recorded one.
  const location = before?.location ?? after?.location ?? null;
  if (location === null) return change;
  return `${change} · ${t(`pain.locations.${location}`, { defaultValue: location })}`;
}

/** Day-group header label: Today / Yesterday / localized date. */
function dayLabel(day: string, t: TFunction): string {
  const today = isoDay(new Date());
  const yesterday = isoDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
  if (day === today) return t('engagement.today');
  if (day === yesterday) return t('engagement.yesterday');
  return new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function SessionHistoryRow({
  session,
  name,
  pain,
  index,
  onPress,
}: {
  session: SessionOut;
  name: string;
  pain: string | null;
  /** Stagger index for the entrance animation. */
  index: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const started = new Date(session.started_at);
  const completedReps = numberField(session.summary, 'completedReps');
  const targetReps = numberField(session.summary, 'targetReps');

  return (
    <FadeInView index={index} className="mb-2">
      <PressableScale
        testID={`history-row-${session.id}`}
        accessibilityRole="button"
        onPress={onPress}
        haptic="light"
        scaleTo={0.98}
        className="rounded-xl border border-slate-200 bg-white px-4 py-3"
      >
        <View className="flex-row items-center justify-between">
          <Text className="flex-1 text-base font-semibold text-slate-900" numberOfLines={1}>
            {name}
          </Text>
          <Text
            className={`ml-3 text-xs font-semibold ${
              session.completed ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {session.completed ? t('sessions.completed') : t('sessions.incomplete')}
          </Text>
        </View>
        <Text className="mt-0.5 text-xs text-slate-500">
          {started.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
        </Text>
        <View className="mt-1 flex-row items-center justify-between">
          {completedReps !== null && targetReps !== null ? (
            <Text className="text-sm text-slate-600">
              {t('sessions.reps', { completed: completedReps, target: targetReps })}
            </Text>
          ) : (
            <View />
          )}
          {pain ? <Text className="text-sm text-slate-600">{pain}</Text> : null}
        </View>
      </PressableScale>
    </FadeInView>
  );
}

/**
 * Session history: the patient's sessions newest-first, grouped by day,
 * with exercise name, reps achieved/planned, pain before→after and a
 * completion badge. Caregivers open it read-only with `?patientId=`.
 */
export default function HistoryScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const allowed = useRoleGuard(['patient', 'caregiver', 'self_user']);
  const params = useLocalSearchParams<{ patientId?: string }>();
  const isSelfData = isSelfDataRole(user?.user.role);
  const patientId = isSelfData ? undefined : params.patientId;

  const sessions = useSessions(patientId ? { patientId } : {}, allowed);
  const plan = useActivePlan(patientId, allowed);
  const templates = useTemplates();
  const pain = useQuery({
    queryKey: ['painEntries', patientId ?? 'self'],
    queryFn: () => listPainEntries(patientId ? { patientId } : {}),
    enabled: allowed,
  });

  if (!allowed) return null;

  const itemById = new Map<string, PlanItemOut>(
    (plan.data?.items ?? []).map((item) => [item.id, item]),
  );
  const nameFor = (session: SessionOut): string => {
    const item = session.plan_item_id !== null ? itemById.get(session.plan_item_id) : undefined;
    const template = templates.data?.find((tpl) => tpl.id === item?.exercise_template_id);
    const name = exerciseNameFor(template, t);
    return name || t('engagement.sessionFallback');
  };

  const groups = groupSessionsByDay(sessions.data ?? []);
  const historyParams = patientId ? `?patientId=${patientId}` : '';
  // Running stagger counter so rows cascade across day-group boundaries.
  let staggerIndex = 0;

  return (
    <Screen>
      <Text className="mt-2 text-2xl font-bold text-slate-900">{t('engagement.historyTitle')}</Text>
      {!isSelfData ? (
        <Text className="mt-1 text-sm text-slate-500">{t('caregiver.readOnly')}</Text>
      ) : null}
      {isSelfData ? <SyncBadge /> : null}

      <View className="mt-4">
        {sessions.isLoading ? (
          <View testID="history-loading">
            <ShimmerRow className="mb-2" />
            <ShimmerRow className="mb-2" />
            <ShimmerRow className="mb-2" />
            <ShimmerRow />
          </View>
        ) : sessions.isError ? (
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void sessions.refetch();
            }}
          />
        ) : groups.length === 0 ? (
          <View className="items-center rounded-2xl border border-slate-200 bg-white px-6 py-8">
            <Image
              source={require('../../../assets/empty/data.png')}
              className="h-40 w-40"
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
            <Text className="mt-4 text-center text-base text-slate-600">
              {t('engagement.historyEmpty')}
            </Text>
          </View>
        ) : (
          groups.map((group) => (
            <View key={group.day} className="mb-3">
              <Text className="mb-2 text-sm font-semibold uppercase text-slate-500">
                {dayLabel(group.day, t)}
              </Text>
              {group.sessions.map((session) => (
                <SessionHistoryRow
                  key={session.id}
                  session={session}
                  name={nameFor(session)}
                  pain={painText(pain.data, session.id, t)}
                  index={staggerIndex++}
                  onPress={() => router.push(`/history/${session.id}${historyParams}`)}
                />
              ))}
            </View>
          ))
        )}
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
