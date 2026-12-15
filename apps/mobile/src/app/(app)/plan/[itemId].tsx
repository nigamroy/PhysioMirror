import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { DisclaimerBanner } from '../../../components/DisclaimerBanner';
import { ExerciseInstructions } from '../../../components/ExerciseInstructions';
import { MessageView } from '../../../components/MessageView';
import { FadeInView } from '../../../components/motion/FadeInView';
import { ShimmerCard } from '../../../components/motion/Shimmer';
import { PrimaryButton } from '../../../components/PrimaryButton';
import { Screen } from '../../../components/Screen';
import { useAuth } from '../../../context/AuthContext';
import { useActivePlan } from '../../../hooks/useActivePlan';
import { useLinkedPatientId } from '../../../hooks/useCareLinks';
import { isSelfDataRole } from '../../../hooks/useRoleGuard';
import { useExerciseName, useTemplates } from '../../../hooks/useTemplates';
import type { PlanItemOut } from '../../../lib/client';

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between border-b border-slate-100 py-3">
      <Text className="text-base text-slate-600">{label}</Text>
      <Text className="text-base font-semibold text-slate-900">{value}</Text>
    </View>
  );
}

/**
 * Exercise detail for one plan item: dose, side, frequency and the
 * clinician's parameter overrides. "Start exercise" is patient-only —
 * caregivers get the same read-only details without any write action.
 */
export default function PlanItemDetail() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  const isSelfData = isSelfDataRole(user?.user.role);
  const { patientId } = useLinkedPatientId();
  const plan = useActivePlan(isSelfData ? undefined : patientId, isSelfData || patientId != null);

  const item: PlanItemOut | undefined = plan.data?.items.find((entry) => entry.id === itemId);
  const name = useExerciseName(item);
  // Template key drives the instructions/illustration lookup.
  const { data: templates } = useTemplates();
  const templateKey = templates?.find((tpl) => tpl.id === item?.exercise_template_id)?.key;

  if (plan.isLoading) {
    return (
      <Screen>
        <View testID="plan-detail-loading" className="mt-4 gap-3">
          <ShimmerCard />
          <ShimmerCard />
        </View>
      </Screen>
    );
  }
  if (plan.isError) {
    return (
      <Screen>
        <MessageView
          title={t('common.error')}
          retryLabel={t('common.retry')}
          onRetry={() => {
            void plan.refetch();
          }}
        />
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }
  if (!item) {
    return (
      <Screen>
        <MessageView title={t('plan.notFound')} />
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  const overrides = Object.entries(item.parameter_overrides ?? {});

  return (
    <Screen>
      <Text className="mt-4 text-2xl font-bold text-slate-900">{name}</Text>

      <FadeInView index={0} className="mt-4 rounded-xl border border-slate-200 bg-white px-4 py-1">
        <DetailRow label={t('plan.sets')} value={String(item.sets)} />
        <DetailRow label={t('plan.reps')} value={String(item.reps)} />
        <DetailRow
          label={t('plan.holdSeconds')}
          value={`${item.hold_seconds}${t('plan.secondsUnit')}`}
        />
        <DetailRow
          label={t('plan.frequency')}
          value={t('plan.perDay', { count: item.frequency_per_day })}
        />
        <DetailRow label={t('plan.sideLabel')} value={t(`side.${item.side}`)} />
      </FadeInView>

      <FadeInView index={1}>
        <ExerciseInstructions exerciseKey={templateKey} />
      </FadeInView>

      <Text className="mt-6 text-base font-semibold text-slate-800">
        {t('plan.overridesTitle')}
      </Text>
      <FadeInView index={2} className="mt-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
        {overrides.length === 0 ? (
          <Text className="text-base text-slate-500">{t('plan.noOverrides')}</Text>
        ) : (
          overrides.map(([key, value]) => (
            <View key={key} className="flex-row justify-between py-1">
              <Text className="text-sm text-slate-600">{key}</Text>
              <Text className="text-sm font-medium text-slate-900">
                {typeof value === 'object' ? JSON.stringify(value) : String(value)}
              </Text>
            </View>
          ))
        )}
      </FadeInView>

      {isSelfData ? (
        <View className="mt-6">
          <PrimaryButton
            testID="start-exercise"
            label={t('plan.start')}
            onPress={() => router.push(`/exercise/${item.id}`)}
          />
        </View>
      ) : null}

      <View className="mt-4">
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </View>

      <DisclaimerBanner />
    </Screen>
  );
}
