/**
 * Weekly AI-insights card for the progress screen.
 *
 * Renders up to three insight rows (bold title + body) under an
 * "AI insights" header with the generated illustration and a
 * generated-at timestamp. Fades in once data arrives; renders nothing
 * while loading and hides entirely when the worker is unavailable
 * (`useAiInsights` resolves to `null` on 503/404/network failure).
 */
import { useEffect, useState } from 'react';
import { Animated, Image, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAiInsights } from '../ai/useAiInsights';

export interface AiInsightCardProps {
  /** Current app language (`i18n.language`); normalized to en|hi|mr. */
  locale: string;
  testID?: string;
}

/** Localized date for the generated-at line; raw ISO when unparsable. */
function formatGeneratedAt(iso: string, locale: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleDateString(locale);
}

export function AiInsightCard({ locale, testID = 'ai-insight-card' }: AiInsightCardProps) {
  const { t } = useTranslation();
  const insights = useAiInsights(locale);
  const [fade] = useState(() => new Animated.Value(0));

  const generatedAt = insights.data?.generated_at;

  useEffect(() => {
    if (insights.data) {
      Animated.timing(fade, { toValue: 1, duration: 350, useNativeDriver: true }).start();
    }
  }, [insights.data, fade]);

  if (!insights.data || insights.data.insights.length === 0) return null;

  return (
    <Animated.View
      testID={testID}
      style={{ opacity: fade }}
      className="rounded-xl border border-slate-200 bg-white p-4"
    >
      <View className="flex-row items-center">
        <Image
          source={require('../../assets/illustrations/ai-coach.png')}
          className="h-12 w-12 rounded-full"
          resizeMode="cover"
          accessibilityIgnoresInvertColors
        />
        <View className="ml-3 flex-1">
          <Text className="text-base font-semibold text-slate-900">{t('ai.insightsTitle')}</Text>
          <Text className="mt-0.5 text-xs text-slate-500">
            {generatedAt
              ? t('ai.generatedAt', { date: formatGeneratedAt(generatedAt, locale) })
              : t('ai.generatedTag')}
          </Text>
        </View>
      </View>

      <View className="mt-3 gap-3">
        {insights.data.insights.slice(0, 3).map((insight, index) => (
          <View key={insight.title} testID={`ai-insight-${index}`}>
            <Text className="text-sm font-semibold text-slate-800">{insight.title}</Text>
            <Text className="mt-0.5 text-sm leading-5 text-slate-600">{insight.body}</Text>
          </View>
        ))}
      </View>

      <Text className="mt-3 text-xs font-medium text-slate-500">{t('ai.generatedTag')}</Text>
    </Animated.View>
  );
}
