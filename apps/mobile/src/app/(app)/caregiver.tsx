import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DosageRequestForm } from '../../components/caregiver/DosageRequestForm';
import { DosageRequestList } from '../../components/caregiver/DosageRequestList';
import { DisclaimerBanner } from '../../components/DisclaimerBanner';
import { MessageView } from '../../components/MessageView';
import { PlanItemCard } from '../../components/PlanItemCard';
import { Screen } from '../../components/Screen';
import { SessionRow } from '../../components/SessionRow';
import { useActivePlan } from '../../hooks/useActivePlan';
import { useLinkedPatientId } from '../../hooks/useCareLinks';
import { useDosageRequests } from '../../hooks/useDosageRequests';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { useSessions } from '../../hooks/useSessions';
import { exerciseNameFor, useTemplates } from '../../hooks/useTemplates';

/**
 * Caregiver home — the linked patient's plan plus recent sessions. D4
 * logistics-only: caregivers never edit the plan, but they can file a
 * dose-change request per plan item that lands in the clinician's queue
 * (POST /patients/{id}/dosage-requests, offline-queued via the outbox).
 */
export default function CaregiverHome() {
  const { t } = useTranslation();
  const allowed = useRoleGuard('caregiver');
  const {
    patientId,
    isLoading: linksLoading,
    isError: linksError,
    refetch: refetchLinks,
  } = useLinkedPatientId();
  const plan = useActivePlan(patientId, patientId != null);
  const sessions = useSessions(patientId ? { patientId } : {}, patientId != null);
  const dosageRequests = useDosageRequests(patientId);
  const templates = useTemplates();
  const [requestingItemId, setRequestingItemId] = useState<string | null>(null);

  if (!allowed) return null;

  const loading = linksLoading || (patientId != null && plan.isLoading);

  return (
    <Screen>
      <View className="mt-2 flex-row items-start justify-between">
        <Text className="flex-1 text-2xl font-bold text-slate-900">{t('caregiver.title')}</Text>
        <View className="flex-row">
          {patientId ? (
            <Pressable
              testID="caregiver-progress"
              accessibilityRole="button"
              onPress={() => router.push(`/progress?patientId=${patientId}`)}
              className="rounded-lg px-3 py-2"
            >
              <Text className="text-base font-medium text-sky-700">{t('progress.title')}</Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/settings')}
            className="rounded-lg px-3 py-2"
          >
            <Text className="text-base font-medium text-sky-700">{t('common.settings')}</Text>
          </Pressable>
        </View>
      </View>

      <View className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3">
        <Text className="text-sm text-sky-900">{t('caregiver.readOnly')}</Text>
      </View>

      {!linksLoading && linksError ? (
        <MessageView
          title={t('common.error')}
          retryLabel={t('common.retry')}
          onRetry={() => {
            void refetchLinks();
          }}
        />
      ) : !linksLoading && !patientId ? (
        <MessageView body={t('caregiver.noLinks')} />
      ) : loading ? (
        <MessageView loading title={t('common.loading')} />
      ) : (
        <>
          <Text className="mt-5 text-lg font-semibold text-slate-800">
            {t('caregiver.planTitle')}
          </Text>
          <View className="mt-2">
            {plan.isError ? (
              <MessageView
                title={t('common.error')}
                retryLabel={t('common.retry')}
                onRetry={() => {
                  void plan.refetch();
                }}
              />
            ) : !plan.data || plan.data.items.length === 0 ? (
              <MessageView body={t('home.noPlan')} />
            ) : (
              // Read-only cards + a "Request change" affordance that files
              // to the clinician queue — the plan itself is never editable.
              plan.data.items.map((item) => (
                <View key={item.id}>
                  <PlanItemCard
                    item={item}
                    name={exerciseNameFor(
                      templates.data?.find((tpl) => tpl.id === item.exercise_template_id),
                      t,
                    )}
                  />
                  {requestingItemId === item.id && patientId ? (
                    <DosageRequestForm
                      item={item}
                      patientId={patientId}
                      onClose={() => {
                        setRequestingItemId(null);
                        void dosageRequests.refetch();
                      }}
                    />
                  ) : (
                    <Pressable
                      testID={`dosage-request-${item.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={t('dosage.requestChange')}
                      onPress={() => setRequestingItemId(item.id)}
                      className="mb-3 min-h-[44px] items-center justify-center rounded-xl border border-sky-300 bg-white px-4 py-2 active:bg-sky-50"
                    >
                      <Text className="text-sm font-semibold text-sky-700">
                        {t('dosage.requestChange')}
                      </Text>
                    </Pressable>
                  )}
                </View>
              ))
            )}
          </View>

          {patientId ? (
            <>
              <Text className="mt-5 text-lg font-semibold text-slate-800">
                {t('dosage.sectionTitle')}
              </Text>
              <View className="mt-2">
                {dosageRequests.isLoading ? (
                  <MessageView loading />
                ) : dosageRequests.isError ? (
                  <MessageView
                    title={t('common.error')}
                    retryLabel={t('common.retry')}
                    onRetry={() => {
                      void dosageRequests.refetch();
                    }}
                  />
                ) : !dosageRequests.data || dosageRequests.data.length === 0 ? (
                  <MessageView body={t('dosage.empty')} />
                ) : (
                  <DosageRequestList requests={dosageRequests.data} />
                )}
              </View>
            </>
          ) : null}

          <Text className="mt-5 text-lg font-semibold text-slate-800">{t('sessions.recent')}</Text>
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
        </>
      )}

      <DisclaimerBanner />
    </Screen>
  );
}
