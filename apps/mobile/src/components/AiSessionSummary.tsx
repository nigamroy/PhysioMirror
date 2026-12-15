/**
 * AI session-summary card — mounted by the exercise screen once a session
 * has been uploaded (the integrator renders it inside the
 * `ai-summary-slot` placeholder with the uploaded session id).
 *
 * The worker endpoint is SSE now: the summary arrives as `token` deltas
 * (one full-text `token` on cache hits) and `done` carries
 * `{text, cached, model}`. The card shows a shimmer while connecting,
 * streams the text live with a cursor, then settles into the final card.
 *
 * Behaviour contract (keep stable — the integrator depends on it):
 * - `sessionId === null`  → renders nothing (session not uploaded yet).
 * - loading/streaming     → shimmer, then progressively revealed text.
 * - success               → summary text + "AI-generated · informational
 *                           only" tag. Never presented as medical advice.
 * - 503 `ai_unavailable` / 404 / network failure → renders nothing.
 */
import { useEffect, useRef, useState } from 'react';
import { Animated, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { MarkdownLite } from './MarkdownLite';
import { isAbortError, streamSessionSummary } from '../ai/stream';

export interface AiSessionSummaryProps {
  /** Uploaded session id; the request fires only once this is non-null. */
  sessionId: string | null;
  /** Exercise name, used for the card's accessible label. */
  exerciseName: string;
}

type Phase = 'idle' | 'loading' | 'streaming' | 'done' | 'failed';

const BAR_HEIGHTS = ['h-3', 'h-3', 'h-3'] as const;

/** Pulsing placeholder shown while the worker generates the summary. */
function Shimmer() {
  const [opacity] = useState(() => new Animated.Value(0.4));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 1, duration: 650, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 650, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.View testID="ai-summary-loading" style={{ opacity }} className="gap-2">
      {BAR_HEIGHTS.map((height, index) => (
        <View
          key={index}
          className={`${height} rounded bg-slate-200 ${index === 2 ? 'w-2/3' : 'w-full'}`}
        />
      ))}
    </Animated.View>
  );
}

/** Small blinking block appended to the text while it streams in. */
function StreamingCursor() {
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.15, duration: 420, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 420, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return (
    <Animated.Text testID="ai-summary-cursor" style={{ opacity }} className="text-sky-600">
      {' ▍'}
    </Animated.Text>
  );
}

export function AiSessionSummary({ sessionId, exerciseName }: AiSessionSummaryProps) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>(sessionId == null ? 'idle' : 'loading');
  const [text, setText] = useState('');
  const accumulated = useRef('');

  useEffect(() => {
    if (sessionId == null) return;
    let alive = true;
    const controller = new AbortController();
    accumulated.current = '';

    // Reset for a fresh stream — deferred so the effect body itself doesn't
    // set state synchronously (react-hooks/set-state-in-effect).
    queueMicrotask(() => {
      if (!alive) return;
      setPhase('loading');
      setText('');
    });

    void streamSessionSummary(
      sessionId,
      (event) => {
        if (!alive) return;
        switch (event.type) {
          case 'token':
            accumulated.current += event.delta;
            setText(accumulated.current);
            setPhase('streaming');
            break;
          case 'done':
            // `done.text` carries the full summary on cache hits.
            if (event.text != null && accumulated.current.length === 0) {
              accumulated.current = event.text;
              setText(event.text);
            }
            setPhase('done');
            break;
          case 'error':
            setPhase('failed');
            break;
          default:
            break;
        }
      },
      { signal: controller.signal },
    ).catch((error: unknown) => {
      // AI unavailable/forbidden/missing → hide the card entirely.
      if (alive && !isAbortError(error)) setPhase('failed');
    });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [sessionId]);

  if (sessionId == null) return null;
  // Finished loading with no usable payload (503/404/network) → hide entirely.
  if (phase === 'failed') return null;
  if (phase === 'done' && text.length === 0) return null;

  return (
    <View
      testID="ai-session-summary"
      accessibilityLabel={t('ai.summaryLabel', { exercise: exerciseName })}
      className="rounded-xl border border-slate-200 bg-white p-4"
    >
      <View className="flex-row items-center justify-between">
        <Text className="text-xs font-semibold uppercase tracking-wide text-sky-700">
          {t('ai.summaryTitle')}
        </Text>
      </View>
      {phase === 'loading' ? (
        <View className="mt-3">
          <Shimmer />
        </View>
      ) : (
        <>
          <View testID="ai-summary-text" className="mt-2">
            <MarkdownLite
              text={text}
              className="text-base leading-6 text-slate-800"
              tail={phase === 'streaming' ? <StreamingCursor /> : null}
            />
          </View>
          {phase === 'done' ? (
            <Text testID="ai-summary-tag" className="mt-3 text-xs font-medium text-slate-500">
              {t('ai.generatedTag')}
            </Text>
          ) : null}
        </>
      )}
    </View>
  );
}
