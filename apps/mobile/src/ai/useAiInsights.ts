/**
 * Weekly AI insights for the progress screen.
 *
 * The query resolves to `null` (instead of throwing) whenever the worker is
 * unavailable — 503 `ai_unavailable`, 404, or a network/timeout failure — so
 * the card can hide itself by checking `data == null` alone.
 */
import { useQuery } from '@tanstack/react-query';

import { getInsights, toAiLocale, type AiInsightsOut } from './client';

export function useAiInsights(language: string | undefined, enabled = true) {
  const locale = toAiLocale(language);
  return useQuery<AiInsightsOut | null>({
    queryKey: ['ai-insights', locale],
    queryFn: async () => {
      try {
        return await getInsights(locale);
      } catch {
        return null;
      }
    },
    enabled,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
}
