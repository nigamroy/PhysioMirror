import { useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { ExerciseStepCard } from '../../../components/guide/ExerciseStepCard';
import { TipCard } from '../../../components/guide/TipCard';
import { MessageView } from '../../../components/MessageView';
import { PrimaryButton } from '../../../components/PrimaryButton';
import { Screen } from '../../../components/Screen';
import { useAuth } from '../../../context/AuthContext';
import { useActivePlan } from '../../../hooks/useActivePlan';
import { useRoleGuard } from '../../../hooks/useRoleGuard';
import { useTemplates } from '../../../hooks/useTemplates';
import {
  EXERCISE_ILLUSTRATIONS,
  instructionStepKeys,
  isExerciseId,
  STEP_ILLUSTRATIONS,
} from '../../../lib/exerciseInstructions';
import {
  addExerciseToSelfPlan,
  isWellnessExerciseId,
  wellnessTemplates,
} from '../../../lib/selfPlan';
import { FIXTURE_EXERCISES } from '../../../pose/fixtures';

const WARMUP_TIPS = ['guide.warmup.tip1', 'guide.warmup.tip2', 'guide.warmup.tip3'] as const;
const COOLDOWN_TIPS = [
  'guide.cooldown.tip1',
  'guide.cooldown.tip2',
  'guide.cooldown.tip3',
] as const;
const SAFETY_NOTES = [
  'guide.detail.safety1',
  'guide.detail.safety2',
  'guide.detail.safety3',
] as const;

/**
 * Exercise detail: hero illustration, numbered step-by-step cards (the
 * first three carry per-step illustrations), safety notes and a link to
 * practice against the recorded replay pipeline. Guidance is generic —
 * the clinician's plan and its parameter overrides always win.
 */
export default function ExerciseDetailScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const params = useLocalSearchParams<{ templateId?: string }>();
  const id = Array.isArray(params.templateId) ? params.templateId[0] : params.templateId;

  // Self-serve (D6): only self_user authors plans — patients' plans are
  // clinician-authored, so the action never renders for them.
  const { user } = useAuth();
  const isSelfUser = user?.user.role === 'self_user';
  const queryClient = useQueryClient();
  const plan = useActivePlan(undefined, isSelfUser);
  const templates = useTemplates();
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState(false);

  if (!allowed) return null;

  // Self-serve users may only open non-clinical exercises (D6) — the bundled
  // definitions flag them `clinicalOnly: false`; anything else is not-found.
  const canView = id !== undefined && (isSelfUser ? isWellnessExerciseId(id) : isExerciseId(id));

  if (!canView) {
    return (
      <Screen>
        <View className="mt-8 items-center">
          <Image
            source={require('../../../../assets/empty/error.png')}
            className="h-40 w-40"
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        </View>
        <MessageView title={t('guide.detail.notFound')} />
        <PrimaryButton label={t('common.back')} variant="ghost" onPress={() => router.back()} />
      </Screen>
    );
  }

  // Wellness exercises carry no step-by-step content or illustrations yet —
  // those sections render only for the instruction-backed ExerciseIds.
  const steps = isExerciseId(id) ? instructionStepKeys(id) : [];
  const stepImages = isExerciseId(id) ? STEP_ILLUSTRATIONS[id] : [];

  // The catalog's exercise ids match template `key`s; resolve the real
  // template id the plan API needs. Undefined while templates load. The
  // wellnessTemplates pass is the defensive blob check — a clinical
  // definition can never reach a self-serve plan even if the server sent it.
  const catalog = isSelfUser ? wellnessTemplates(templates.data ?? []) : (templates.data ?? []);
  const template = catalog.find((tpl) => tpl.key === id);
  const alreadyInPlan =
    template != null &&
    (plan.data?.items ?? []).some((item) => item.exercise_template_id === template.id);

  const addToPlan = async () => {
    if (!template || !user || adding) return;
    setAdding(true);
    setAddError(false);
    try {
      const next = await addExerciseToSelfPlan({
        patientId: user.user.id,
        plan: plan.data ?? null,
        exerciseTemplateId: template.id,
      });
      queryClient.setQueryData(['activePlan', 'self'], next);
      await queryClient.invalidateQueries({ queryKey: ['activePlan'] });
    } catch {
      setAddError(true);
    } finally {
      setAdding(false);
    }
  };

  const practice = () => {
    // Same replay entry point as the developer menu — a recorded landmark
    // fixture drives the exercise screen, no camera needed.
    router.push({
      pathname: '/exercise/[itemId]',
      params: {
        itemId: id,
        mode: 'replay',
        exerciseId: id,
        scenario: 'correct_reps',
        speed: '4',
      },
    });
  };

  return (
    <Screen>
      <View className="mt-4 flex-row items-center">
        <Text
          className="text-base font-semibold text-sky-700"
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="library-detail-back"
        >
          {`‹ ${t('common.back')}`}
        </Text>
      </View>

      <Text className="mt-2 text-2xl font-bold text-slate-900">{t(`exercise.${id}`)}</Text>
      {isExerciseId(id) ? (
        <Text className="mt-0.5 text-sm font-medium text-sky-800">
          {t(`guide.library.joints.${id}`)}
        </Text>
      ) : null}
      <Text className="mt-1 text-sm text-slate-600">
        {isExerciseId(id) ? t(`guide.library.blurbs.${id}`) : t(`exercise.${id}.description`)}
      </Text>

      {isSelfUser ? (
        <View className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3">
          <Text className="text-sm text-sky-900">{t('selfServe.wellnessNote')}</Text>
        </View>
      ) : null}

      {isExerciseId(id) ? (
        <Image
          testID="detail-hero"
          source={EXERCISE_ILLUSTRATIONS[id]}
          className="mt-4 h-52 w-full self-center"
          resizeMode="contain"
          accessibilityLabel={t(`exercise.${id}`)}
        />
      ) : null}

      <Pressable
        testID="detail-setup-link"
        accessibilityRole="button"
        onPress={() => router.push('/camera-setup')}
        className="mt-4 flex-row items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
      >
        <Text className="text-base font-semibold text-slate-900">
          {t('guide.library.setupLink')}
        </Text>
        <Text className="text-base font-medium text-sky-700">›</Text>
      </Pressable>

      {steps.length > 0 ? (
        <Text className="mb-2 mt-6 text-sm font-semibold uppercase text-slate-500">
          {t('guide.detail.stepsTitle')}
        </Text>
      ) : null}
      {steps.map((key, index) => (
        <ExerciseStepCard
          key={key}
          testID={`detail-step-${index + 1}`}
          index={index + 1}
          text={t(key)}
          image={index < stepImages.length ? stepImages[index] : undefined}
        />
      ))}

      <View className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
        <Text className="text-sm font-semibold text-amber-900">
          {t('guide.detail.safetyTitle')}
        </Text>
        {SAFETY_NOTES.map((key) => (
          <View key={key} className="mt-1 flex-row">
            <Text className="w-4 text-amber-800">•</Text>
            <Text className="flex-1 text-sm leading-5 text-amber-900">{t(key)}</Text>
          </View>
        ))}
        <Text className="mt-2 text-xs text-amber-800">{t('instructions.generalNote')}</Text>
      </View>

      {isSelfUser ? (
        <View className="mt-4">
          <PrimaryButton
            testID="detail-add-to-plan"
            label={alreadyInPlan ? t('selfServe.alreadyInPlan') : t('selfServe.addToPlan')}
            loading={adding}
            disabled={alreadyInPlan || template == null}
            onPress={() => {
              void addToPlan();
            }}
          />
          {addError ? (
            <Text className="mt-2 text-sm text-red-700" accessibilityRole="alert">
              {t('selfServe.addFailed')}
            </Text>
          ) : null}
        </View>
      ) : null}

      {/* Replay practice needs a landmark fixture — only the original
          four exercises ship them. */}
      {id !== undefined && FIXTURE_EXERCISES.includes(id) ? (
        <View className="mt-4">
          <PrimaryButton
            testID="detail-replay"
            label={t('guide.detail.practiceReplay')}
            variant="ghost"
            onPress={practice}
          />
        </View>
      ) : null}

      <Text className="mb-2 mt-6 text-sm font-semibold uppercase text-slate-500">
        {t('guide.prepareTitle')}
      </Text>
      <TipCard
        image={require('../../../../assets/illustrations/warmup.png')}
        title={t('guide.warmup.title')}
        body={t('guide.warmup.body')}
        bullets={WARMUP_TIPS.map((key) => t(key))}
      />
      <TipCard
        image={require('../../../../assets/illustrations/cooldown.png')}
        title={t('guide.cooldown.title')}
        body={t('guide.cooldown.body')}
        bullets={COOLDOWN_TIPS.map((key) => t(key))}
      />
    </Screen>
  );
}
