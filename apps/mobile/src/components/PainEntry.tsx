import { useEffect, useState } from 'react';
import { Text, TextInput, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { PAIN_LOCATIONS, type PainLocation } from '../lib/client';
import { PrimaryButton } from './PrimaryButton';
import { PressableScale } from './motion/PressableScale';

interface PainEntryProps {
  /** i18n key for the heading (pain.beforeTitle / pain.afterTitle / pain.adhocTitle). */
  titleKey: string;
  onSubmit: (score: number, note: string | null, location: PainLocation | null) => void;
  /** Optional skip action (before/after flows) — hidden for ad-hoc logging. */
  onSkip?: () => void;
  testID?: string;
}

const SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

// Severity ramp for the animated indicator bar (emerald → amber → red).
const SEVERITY_COLORS = ['#059669', '#f59e0b', '#dc2626'];

function chipColor(score: number): string {
  if (score <= 3) return 'border-emerald-300';
  if (score <= 6) return 'border-amber-300';
  return 'border-red-300';
}

function chipSelectedColor(score: number): string {
  if (score <= 3) return 'border-emerald-600 bg-emerald-600';
  if (score <= 6) return 'border-amber-500 bg-amber-500';
  return 'border-red-600 bg-red-600';
}

/**
 * Pain score capture: a 0–10 selector plus an optional free-text note.
 * Used for the before/after exercise steps and the ad-hoc entry on the
 * progress screen. Score chips pop on press and the severity bar slides
 * along the green→red ramp with the picked value.
 */
export function PainEntry({ titleKey, onSubmit, onSkip, testID }: PainEntryProps) {
  const { t } = useTranslation();
  const [score, setScore] = useState<number | null>(null);
  const [note, setNote] = useState('');
  /** Optional single-select body region — tapping the picked chip clears it. */
  const [location, setLocation] = useState<PainLocation | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const level = useSharedValue(0);

  useEffect(() => {
    level.value = withTiming(score ?? 0, { duration: 250 });
  }, [level, score]);

  const fillStyle = useAnimatedStyle(() => ({
    width: (level.value / 10) * barWidth,
    backgroundColor:
      interpolateColor(level.value, [0, 5, 10], SEVERITY_COLORS) ?? SEVERITY_COLORS[0],
  }));

  const submit = () => {
    if (score === null) return;
    const trimmed = note.trim();
    onSubmit(score, trimmed.length > 0 ? trimmed : null, location);
  };

  return (
    <View testID={testID} className="rounded-xl border border-slate-200 bg-white p-4">
      <Text className="text-lg font-bold text-slate-900">{t(titleKey)}</Text>
      <Text className="mt-1 text-sm text-slate-600">{t('pain.scoreLabel')}</Text>

      <View className="mt-3 flex-row flex-wrap gap-2">
        {SCORES.map((value) => {
          const selected = score === value;
          return (
            <PressableScale
              key={value}
              testID={`pain-score-${value}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setScore(value)}
              haptic="selection"
              scaleTo={0.85}
              className={`h-11 w-11 items-center justify-center rounded-full border-2 ${
                selected ? chipSelectedColor(value) : `${chipColor(value)} bg-white`
              }`}
            >
              <Text
                className={`text-base font-semibold ${selected ? 'text-white' : 'text-slate-800'}`}
              >
                {value}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      {/* animated severity bar — slides to score/10 along green→red */}
      <View
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100"
        onLayout={(e: LayoutChangeEvent) => setBarWidth(e.nativeEvent.layout.width)}
      >
        <Animated.View className="h-full rounded-full" style={fillStyle} />
      </View>

      <View className="mt-2 flex-row justify-between">
        <Text className="text-xs text-slate-500">{t('pain.scaleLow')}</Text>
        <Text className="text-xs text-slate-500">{t('pain.scaleHigh')}</Text>
      </View>

      {/* optional body-region chips — single select, re-tap clears */}
      <Text className="mt-4 text-sm font-medium text-slate-700">{t('pain.locationLabel')}</Text>
      <View className="mt-2 flex-row flex-wrap gap-2">
        {PAIN_LOCATIONS.map((region) => {
          const selected = location === region;
          return (
            <PressableScale
              key={region}
              testID={`pain-location-${region}`}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setLocation(selected ? null : region)}
              haptic="selection"
              scaleTo={0.92}
              className={`rounded-full border px-3 py-2 ${
                selected ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'
              }`}
            >
              <Text className={`text-sm font-medium ${selected ? 'text-white' : 'text-slate-700'}`}>
                {t(`pain.locations.${region}`)}
              </Text>
            </PressableScale>
          );
        })}
      </View>

      <Text className="mt-4 text-sm font-medium text-slate-700">{t('pain.noteLabel')}</Text>
      <TextInput
        testID="pain-note"
        value={note}
        onChangeText={setNote}
        placeholder={t('pain.notePlaceholder')}
        multiline
        className="mt-1 min-h-[64px] rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900"
        placeholderTextColor="#94a3b8"
      />

      <View className="mt-4">
        <PrimaryButton
          testID="pain-submit"
          label={t('pain.submit')}
          disabled={score === null}
          onPress={submit}
        />
      </View>
      {onSkip ? (
        <View className="mt-2">
          <PrimaryButton
            testID="pain-skip"
            label={t('pain.skip')}
            variant="ghost"
            onPress={onSkip}
          />
        </View>
      ) : null}
    </View>
  );
}
