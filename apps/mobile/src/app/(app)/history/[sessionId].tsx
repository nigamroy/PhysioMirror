import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../../../components/DisclaimerBanner';
import { MessageView } from '../../../components/MessageView';
import { ConfettiBurst } from '../../../components/motion/ConfettiBurst';
import { ShimmerCard } from '../../../components/motion/Shimmer';
import { PrimaryButton } from '../../../components/PrimaryButton';
import { Screen } from '../../../components/Screen';
import { SessionDetailPanel } from '../../../components/SessionDetailPanel';
import { useAuth } from '../../../context/AuthContext';
import { useActivePlan } from '../../../hooks/useActivePlan';
import { isSelfDataRole, useRoleGuard } from '../../../hooks/useRoleGuard';
import { useSessions } from '../../../hooks/useSessions';
import { exerciseNameFor, useTemplates } from '../../../hooks/useTemplates';
import { listPainEntries, type PlanItemOut } from '../../../lib/client';

/**
 * Session detail: per-rep results, form corrections, duration, ROM range
 * and linked pain entries for one recorded session. The list endpoint
 * already returns full SessionOut objects (rep_results eager-loaded), so
 * the row is read out of the shared sessions query rather than a second
 * request. Caregivers view it read-only with `?patientId=`.
 */
export default function SessionDetailScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const allowed = useRoleGuard(['patient', 'caregiver', 'self_user']);
  const params = useLocalSearchParams<{ sessionId: string; patientId?: string }>();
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

  const session = sessions.data?.find((s) => s.id === params.sessionId);
  const item: PlanItemOut | undefined =
    session?.plan_item_id != null
      ? plan.data?.items.find((entry) => entry.id === session.plan_item_id)
      : undefined;
  const template = templates.data?.find((tpl) => tpl.id === item?.exercise_template_id);
  const name = exerciseNameFor(template, t) || t('engagement.sessionFallback');

  const sessionPain = pain.data?.filter((e) => e.session_id === params.sessionId) ?? [];

  return (
    <Screen>
      {sessions.isLoading ? (
        <View testID="session-detail-loading" className="mt-4 gap-3">
          <ShimmerCard />
          <ShimmerCard />
        </View>
      ) : sessions.isError ? (
        <MessageView
          title={t('common.error')}
          retryLabel={t('common.retry')}
          onRetry={() => {
            void sessions.refetch();
          }}
        />
      ) : !session ? (
        <MessageView title={t('engagement.notFound')} />
      ) : (
        <View className="mt-2">
          {/* one-shot celebration for a completed session */}
          {session.completed ? <ConfettiBurst /> : null}
          <SessionDetailPanel session={session} painEntries={sessionPain} exerciseName={name} />
        </View>
      )}

      <View className="mt-4">
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
