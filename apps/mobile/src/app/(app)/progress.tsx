import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { AdherenceRing } from '../../components/AdherenceRing';
import { AiInsightCard } from '../../components/AiInsightCard';
import { AskCoachCard } from '../../components/AskCoachCard';
import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { LineChart } from '../../components/LineChart';
import { MessageView } from '../../components/MessageView';
import { PainEntry } from '../../components/PainEntry';
import { Screen } from '../../components/Screen';
import { SessionRow } from '../../components/SessionRow';
import { SyncBadge } from '../../components/SyncBadge';
import { useAuth } from '../../context/AuthContext';
import { useActivePlan } from '../../hooks/useActivePlan';
import { isSelfDataRole, useRoleGuard } from '../../hooks/useRoleGuard';
import { useSessions } from '../../hooks/useSessions';
import { getAdherence, getPainTrend, getRomTrend, type PainLocation } from '../../lib/client';
import { getSyncEngine } from '../../lib/outbox';

/** yyyy-mm-dd in local time (analytics endpoints take `date`). */
function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Monday 00:00 of the current week → today. */
function thisWeekRange(): { from: string; to: string } {
  const now = new Date();
  const monday = new Date(now);
  // JS: Sunday = 0 → shift so Monday is the week's start.
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  return { from: isoDay(monday), to: isoDay(now) };
}

function ChartCard({
  title,
  empty,
  values,
  minY,
  maxY,
  error = false,
  onRetry,
}: {
  title: string;
  empty: string;
  values: number[];
  minY?: number;
  maxY?: number;
  /** Fetch failed — show an error + retry rather than the empty state. */
  error?: boolean;
  onRetry?: () => void;
}) {
  const { width } = useWindowDimensions();
  const { t } = useTranslation();
  // Screen px-5 (20×2) + card px-4 (16×2) ≈ 72 horizontal padding.
  const chartWidth = Math.max(width - 72, 120);
  return (
    <View className="rounded-xl border border-slate-200 bg-white p-4">
      <Text className="text-base font-semibold text-slate-800">{title}</Text>
      {error ? (
        <MessageView title={t('common.error')} retryLabel={t('common.retry')} onRetry={onRetry} />
      ) : values.length === 0 ? (
        <Text className="py-6 text-center text-sm text-slate-500">{empty}</Text>
      ) : (
        <View className="mt-2">
          <LineChart points={values} width={chartWidth} minY={minY} maxY={maxY} />
        </View>
      )}
    </View>
  );
}

/**
 * Progress screen — patients see their own data; caregivers open it with
 * `?patientId=` (read-only — the API enforces the same scoping).
 *
 * Sections: pending-sync badge, this-week adherence, ROM trend for the
 * first plan item, pain trend, recent sessions, and (patients only) an
 * ad-hoc pain logger.
 */
export default function ProgressScreen() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const allowed = useRoleGuard(['patient', 'caregiver', 'self_user']);
  const params = useLocalSearchParams<{ patientId?: string }>();
  const isSelfData = isSelfDataRole(user?.user.role);
  const patientId = isSelfData ? undefined : params.patientId;

  const plan = useActivePlan(patientId, allowed);
  const firstItemId = plan.data?.items[0]?.id;
  const { from, to } = thisWeekRange();

  const adherence = useQuery({
    queryKey: ['adherence', patientId ?? 'self', from, to],
    queryFn: () => getAdherence(from, to, patientId),
    enabled: allowed,
  });
  const sessions = useSessions(patientId ? { patientId } : {}, allowed);
  const romTrend = useQuery({
    queryKey: ['romTrend', firstItemId],
    queryFn: () => getRomTrend(firstItemId as string),
    enabled: allowed && firstItemId != null,
  });
  const painTrend = useQuery({
    queryKey: ['painTrend', patientId ?? 'self'],
    queryFn: () => getPainTrend(patientId),
    enabled: allowed,
  });

  const [showPainLogger, setShowPainLogger] = useState(false);
  const [painLogged, setPainLogged] = useState(false);

  if (!allowed) return null;

  const romValues =
    romTrend.data
      ?.map((p) => p.max_peak_angle)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v)) ?? [];
  const painValues = (painTrend.data?.map((p) => p.score) ?? []).filter(Number.isFinite);

  const logAdhocPain = (score: number, note: string | null, location: PainLocation | null) => {
    void getSyncEngine()
      .enqueueAndSync('pain', {
        session_id: null,
        timing: 'adhoc',
        score,
        note,
        location,
      })
      .then(() => {
        setShowPainLogger(false);
        setPainLogged(true);
        void painTrend.refetch();
      });
  };

  return (
    <Screen>
      <Text className="mt-2 text-2xl font-bold text-slate-900">{t('progress.title')}</Text>
      {!isSelfData ? (
        <Text className="mt-1 text-sm text-slate-500">{t('caregiver.readOnly')}</Text>
      ) : null}

      {isSelfData ? <SyncBadge /> : null}

      {/* this week adherence */}
      <Text className="mt-5 text-lg font-semibold text-slate-800">{t('progress.thisWeek')}</Text>
      <View className="mt-2 rounded-xl border border-slate-200 bg-white p-4">
        {adherence.isLoading ? (
          <MessageView loading />
        ) : adherence.isError || !adherence.data ? (
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void adherence.refetch();
            }}
          />
        ) : (
          <View className="flex-row items-center justify-between">
            <View className="flex-1 pr-3">
              <Text className="text-base text-slate-700">
                {t('progress.adherence', {
                  done: adherence.data.completed_sessions,
                  planned: adherence.data.planned_sessions,
                })}
              </Text>
              <Text className="mt-1 text-2xl font-bold text-sky-800">
                {t('progress.adherencePct', {
                  pct: Math.round(
                    Number.isFinite(adherence.data.adherence_pct)
                      ? Math.min(100, Math.max(0, adherence.data.adherence_pct))
                      : 0,
                  ),
                })}
              </Text>
            </View>
            <AdherenceRing testID="adherence-ring" pct={adherence.data.adherence_pct} size={72} />
          </View>
        )}
      </View>

      {/* AI coach entry + weekly AI insights (hidden when unavailable) */}
      {isSelfData ? (
        <View className="mt-5">
          <AskCoachCard onPress={() => router.push('/coach')} />
        </View>
      ) : null}
      <View className="mt-3">
        <AiInsightCard locale={i18n.language} />
      </View>

      {/* charts */}
      <Text className="mt-5 text-lg font-semibold text-slate-800">{t('progress.trends')}</Text>
      <View className="mt-2 gap-3">
        <ChartCard
          title={t('progress.romTrend')}
          empty={t('progress.noChartData')}
          values={romValues}
          error={romTrend.isError}
          onRetry={() => {
            void romTrend.refetch();
          }}
        />
        <ChartCard
          title={t('progress.painTrend')}
          empty={t('progress.noChartData')}
          values={painValues}
          minY={0}
          maxY={10}
          error={painTrend.isError}
          onRetry={() => {
            void painTrend.refetch();
          }}
        />
      </View>

      {/* ad-hoc pain entry (patients only) */}
      {isSelfData ? (
        <View className="mt-5">
          {showPainLogger ? (
            <PainEntry
              titleKey="pain.adhocTitle"
              testID="adhoc-pain"
              onSubmit={logAdhocPain}
              onSkip={() => setShowPainLogger(false)}
            />
          ) : (
            <Pressable
              testID="log-pain"
              accessibilityRole="button"
              onPress={() => {
                setPainLogged(false);
                setShowPainLogger(true);
              }}
              className="rounded-xl border border-sky-300 bg-sky-50 px-4 py-3"
            >
              <Text className="text-center text-base font-semibold text-sky-800">
                {t('pain.logPain')}
              </Text>
            </Pressable>
          )}
          {painLogged ? (
            <Text className="mt-2 text-center text-sm text-emerald-700">{t('pain.recorded')}</Text>
          ) : null}
        </View>
      ) : null}

      {/* recent sessions */}
      <View className="mt-5 flex-row items-center justify-between">
        <Text className="text-lg font-semibold text-slate-800">{t('sessions.recent')}</Text>
        <Pressable
          testID="progress-history"
          accessibilityRole="button"
          onPress={() => router.push(patientId ? `/history?patientId=${patientId}` : '/history')}
          className="rounded-lg px-2 py-1"
        >
          <Text className="text-base font-medium text-sky-700">{t('engagement.viewAll')}</Text>
        </Pressable>
      </View>
      <View className="mt-2">
        {sessions.isLoading ? (
          <MessageView loading />
        ) : sessions.isError ? (
          <MessageView
            title={t('common.error')}
            retryLabel={t('common.retry')}
            onRetry={() => {
              void sessions.refetch();
            }}
          />
        ) : !sessions.data || sessions.data.length === 0 ? (
          <MessageView body={t('sessions.none')} />
        ) : (
          sessions.data
            .slice(0, 10)
            .map((session) => <SessionRow key={session.id} session={session} />)
        )}
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
