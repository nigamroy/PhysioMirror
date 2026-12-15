import { router } from 'expo-router';
import { useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { TipCard } from '../../components/guide/TipCard';
import { Screen } from '../../components/Screen';
import { useAuth } from '../../context/AuthContext';
import { useRoleGuard } from '../../hooks/useRoleGuard';
import { EXERCISE_IDS, EXERCISE_ILLUSTRATIONS, isExerciseId } from '../../lib/exerciseInstructions';
import { WELLNESS_EXERCISE_IDS } from '../../lib/selfPlan';

/** Warm-up / cool-down tips — generic mobility guidance, not plan advice. */
const WARMUP_TIPS = ['guide.warmup.tip1', 'guide.warmup.tip2', 'guide.warmup.tip3'] as const;
const COOLDOWN_TIPS = [
  'guide.cooldown.tip1',
  'guide.cooldown.tip2',
  'guide.cooldown.tip3',
] as const;

/**
 * Exercise library: every movement template with its illustration, target
 * joints and a plain-language blurb, plus a search field and warm-up /
 * cool-down guidance. Entries are descriptive only — sets, reps and limits
 * always come from the clinician's plan.
 */
export default function LibraryScreen() {
  const { t } = useTranslation();
  const allowed = useRoleGuard(['patient', 'self_user']);
  const { user } = useAuth();
  const isSelfUser = user?.user.role === 'self_user';
  const [query, setQuery] = useState('');

  if (!allowed) return null;

  // Self-serve users browse only the non-clinical (wellness-safe) catalog —
  // defensive local filter on the bundled definitions; the API filters its
  // template list server-side too.
  const catalogIds: readonly string[] = isSelfUser ? WELLNESS_EXERCISE_IDS : EXERCISE_IDS;

  const needle = query.trim().toLowerCase();
  const visible = catalogIds.filter((id) => {
    if (!needle) return true;
    const haystack = [
      t(`exercise.${id}`),
      isExerciseId(id) ? t(`guide.library.joints.${id}`) : '',
      isExerciseId(id) ? t(`guide.library.blurbs.${id}`) : t(`exercise.${id}.description`),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });

  const openDetail = (id: string) => {
    router.push({ pathname: '/library/[templateId]', params: { templateId: id } });
  };

  return (
    <Screen>
      <View className="mt-4 flex-row items-center">
        <Text
          className="text-base font-semibold text-sky-700"
          onPress={() => router.back()}
          accessibilityRole="button"
          testID="library-back"
        >
          {`‹ ${t('common.back')}`}
        </Text>
      </View>
      <Text className="mt-2 text-2xl font-bold text-slate-900">{t('guide.library.title')}</Text>
      <Text className="mt-1 text-sm text-slate-500">{t('guide.library.subtitle')}</Text>

      {isSelfUser ? (
        <View
          testID="library-wellness-disclaimer"
          className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3"
        >
          <Text className="text-sm text-sky-900">{t('guide.library.wellnessDisclaimer')}</Text>
        </View>
      ) : null}

      <TextInput
        testID="library-search"
        value={query}
        onChangeText={setQuery}
        placeholder={t('guide.library.searchPlaceholder')}
        placeholderTextColor="#94a3b8"
        className="mt-4 rounded-xl border border-slate-300 bg-white px-4 py-3 text-base text-slate-900"
      />

      <Pressable
        testID="library-setup-link"
        accessibilityRole="button"
        onPress={() => router.push('/camera-setup')}
        className="mt-3 flex-row items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 active:bg-slate-100"
      >
        <Text className="text-base font-semibold text-slate-900">
          {t('guide.library.setupLink')}
        </Text>
        <Text className="text-base font-medium text-sky-700">›</Text>
      </Pressable>

      <View className="mt-4">
        {visible.length === 0 ? (
          <View
            testID="library-empty"
            className="items-center rounded-2xl border border-slate-200 bg-white px-6 py-8"
          >
            <Image
              source={require('../../../assets/empty/library.png')}
              className="h-36 w-36"
              resizeMode="contain"
              accessibilityIgnoresInvertColors
            />
            <Text className="mt-4 text-center text-base text-slate-600">
              {t('guide.library.noMatches')}
            </Text>
          </View>
        ) : (
          visible.map((id) => (
            <Pressable
              key={id}
              testID={`library-item-${id}`}
              accessibilityRole="button"
              onPress={() => openDetail(id)}
              className="mb-3 flex-row items-center rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm active:bg-slate-100"
            >
              {isExerciseId(id) ? (
                <Image
                  source={EXERCISE_ILLUSTRATIONS[id]}
                  className="h-16 w-16"
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : null}
              <View className={isExerciseId(id) ? 'ml-3 flex-1' : 'flex-1'}>
                <Text className="text-base font-semibold text-slate-900">
                  {t(`exercise.${id}`)}
                </Text>
                {isExerciseId(id) ? (
                  <Text className="mt-0.5 text-xs font-medium text-sky-800">
                    {t(`guide.library.joints.${id}`)}
                  </Text>
                ) : null}
                <Text className="mt-0.5 text-sm text-slate-600">
                  {isExerciseId(id)
                    ? t(`guide.library.blurbs.${id}`)
                    : t(`exercise.${id}.description`)}
                </Text>
              </View>
              <Text className="ml-2 text-lg text-slate-400">›</Text>
            </Pressable>
          ))
        )}
      </View>

      <Text className="mb-2 mt-2 text-sm font-semibold uppercase text-slate-500">
        {t('guide.prepareTitle')}
      </Text>
      <TipCard
        testID="warmup-card"
        image={require('../../../assets/illustrations/warmup.png')}
        title={t('guide.warmup.title')}
        body={t('guide.warmup.body')}
        bullets={WARMUP_TIPS.map((key) => t(key))}
      />
      <TipCard
        testID="cooldown-card"
        image={require('../../../assets/illustrations/cooldown.png')}
        title={t('guide.cooldown.title')}
        body={t('guide.cooldown.body')}
        bullets={COOLDOWN_TIPS.map((key) => t(key))}
      />
    </Screen>
  );
}
