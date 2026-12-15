import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  EXERCISE_ILLUSTRATIONS,
  instructionStepKeys,
  isExerciseId,
} from '../lib/exerciseInstructions';

interface ExerciseInstructionsProps {
  /** `ExerciseTemplateOut.key` — unknown keys hide the panel entirely. */
  exerciseKey: string | null | undefined;
}

/**
 * Collapsible "How to do it" panel: bundled illustration plus numbered,
 * translated steps. Copy is generic guidance — the clinician's plan and
 * overrides (shown separately) always take precedence.
 */
export function ExerciseInstructions({ exerciseKey }: ExerciseInstructionsProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  if (!isExerciseId(exerciseKey)) return null;
  const illustration = EXERCISE_ILLUSTRATIONS[exerciseKey];

  return (
    <View className="mt-6 rounded-2xl border border-slate-200 bg-white px-4 py-3">
      <Pressable
        testID="instructions-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((prev) => !prev)}
        className="flex-row items-center justify-between py-1"
      >
        <Text className="text-base font-semibold text-slate-800">{t('instructions.title')}</Text>
        <Text className="text-xl text-slate-400">{expanded ? '▴' : '▾'}</Text>
      </Pressable>

      {expanded ? (
        <View className="pb-1 pt-2">
          <Image
            testID="instructions-illustration"
            source={illustration}
            className="h-44 w-full self-center"
            resizeMode="contain"
            accessibilityLabel={t(`exercise.${exerciseKey}`)}
          />
          <View className="mt-3">
            {instructionStepKeys(exerciseKey).map((key, index) => (
              <View key={key} className="mt-2 flex-row">
                <Text className="w-6 text-base font-semibold text-sky-700">{index + 1}.</Text>
                <Text className="flex-1 text-base leading-6 text-slate-700">{t(key)}</Text>
              </View>
            ))}
          </View>
          <View className="mt-4 rounded-xl bg-slate-100 px-3 py-2.5">
            <Text className="text-sm leading-5 text-slate-600">
              {t('instructions.generalNote')}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
