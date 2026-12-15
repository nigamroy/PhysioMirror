import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import type { PerceivedDifficulty } from '../lib/client';
import { PrimaryButton } from './PrimaryButton';
import { PressableScale } from './motion/PressableScale';

const OPTIONS: { value: PerceivedDifficulty; labelKey: string }[] = [
  { value: 'too_easy', labelKey: 'difficulty.tooEasy' },
  { value: 'just_right', labelKey: 'difficulty.justRight' },
  { value: 'too_hard', labelKey: 'difficulty.tooHard' },
];

interface DifficultyPromptProps {
  /** One tap both picks and confirms — the value flows into session.summary. */
  onSelect: (difficulty: PerceivedDifficulty) => void;
  /** The prompt is optional — skip continues without recording an answer. */
  onSkip: () => void;
  testID?: string;
}

/**
 * Optional post-session "How did that feel?" step. A single tap on a choice
 * resolves the prompt immediately (no separate confirm) so it costs the
 * patient one touch; skipping stores nothing. The picked value lands inside
 * the free-form `session.summary` blob as `perceived_difficulty` — the API
 * contract deliberately has no dedicated field for it.
 */
export function DifficultyPrompt({ onSelect, onSkip, testID }: DifficultyPromptProps) {
  const { t } = useTranslation();
  return (
    <View testID={testID} className="rounded-xl border border-slate-200 bg-white p-4">
      <Text className="text-lg font-bold text-slate-900">{t('difficulty.title')}</Text>
      <View className="mt-4 gap-3">
        {OPTIONS.map((option) => (
          <PressableScale
            key={option.value}
            testID={`difficulty-${option.value}`}
            accessibilityRole="button"
            onPress={() => onSelect(option.value)}
            haptic="selection"
            scaleTo={0.97}
            className="min-h-12 items-center justify-center rounded-xl border border-slate-300 bg-slate-50 px-4"
          >
            <Text className="text-base font-semibold text-slate-800">{t(option.labelKey)}</Text>
          </PressableScale>
        ))}
      </View>
      <View className="mt-4">
        <PrimaryButton
          testID="difficulty-skip"
          label={t('common.skip')}
          variant="ghost"
          onPress={onSkip}
        />
      </View>
    </View>
  );
}
