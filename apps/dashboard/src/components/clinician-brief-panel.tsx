'use client';

/**
 * AI clinician brief panel — "Generate" streams
 * `POST /api/v1/ai/clinician-brief` (SSE) and renders the draft as it
 * arrives, ChatGPT-style: a quiet status line while the model works, a
 * blinking cursor on the growing text, and a Cancel button mid-stream.
 *
 * `thinking` events surface only as a generic "Analyzing…" hint — raw
 * reasoning text is never shown. `tool` events map to calm status lines.
 * `done` finalises the draft (preferring its authoritative `text` over the
 * accumulated deltas); `error` events fall back to the error UI, and the
 * in-flight request aborts on unmount or Cancel.
 *
 * The last result is cached in a module-level Map keyed by patient id so
 * navigating away and back (component remount) doesn't refetch — the
 * cache lives for the browser session only.
 */
import { useEffect, useRef, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { Spinner } from '@/components/feedback';
import { streamClinicianBrief } from '@/lib/ai';
import { ApiError } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { ClinicianBriefOut } from '@/lib/types';

/** Session-scoped cache of generated briefs, keyed by patient id. */
const briefCache = new Map<string, ClinicianBriefOut>();

/** Map a `tool` event name to a calm human-readable status line. */
function toolStatus(name: string | undefined): string {
  switch (name) {
    case 'recent_sessions':
    case 'sessions':
    case 'list_sessions':
      return 'Checking recent sessions…';
    case 'adherence':
      return 'Checking adherence…';
    case 'alerts':
    case 'list_alerts':
      return 'Checking recent alerts…';
    default:
      return 'Analyzing patient data…';
  }
}

export function ClinicianBriefPanel({ patientId }: { patientId: string }) {
  const { accessToken } = useAuth();
  const [brief, setBrief] = useState<ClinicianBriefOut | null>(
    () => briefCache.get(patientId) ?? null,
  );
  const [streaming, setStreaming] = useState(false);
  const [streamedText, setStreamedText] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [servedCached, setServedCached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  // Abort any in-flight stream when the panel unmounts — and never set
  // state afterwards (the stream's finally-block still resolves).
  useEffect(
    () => () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    },
    [],
  );

  function cancel() {
    abortRef.current?.abort();
    setStreaming(false);
    setStatus(null);
  }

  async function generate() {
    if (!accessToken || streaming) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setStreaming(true);
    setError(null);
    setServedCached(false);
    setStreamedText('');
    setStatus('Analyzing patient data…');

    let accumulated = '';
    let model: string | null = null;
    let streamFailed = false;

    try {
      const done = await streamClinicianBrief(patientId, {
        token: accessToken,
        signal: controller.signal,
        onToken: (delta) => {
          accumulated += delta;
          setStreamedText(accumulated);
          setStatus(null);
        },
        onEvent: (event) => {
          if (event.type === 'meta') {
            model = event.data.model ?? null;
          } else if (event.type === 'thinking') {
            setStatus('Analyzing patient data…');
          } else if (event.type === 'tool') {
            setStatus(toolStatus(event.data.name));
          } else if (event.type === 'error') {
            streamFailed = true;
            setError(`AI unavailable — ${event.data.message ?? 'brief generation failed.'}`);
          }
        },
      });

      if (controller.signal.aborted) {
        // Cancelled — keep whatever was there before.
      } else if (done) {
        const result: ClinicianBriefOut = {
          brief: done.text ?? accumulated,
          generated_at: new Date().toISOString(),
          model: done.model ?? model ?? 'unknown',
        };
        briefCache.set(patientId, result);
        setBrief(result);
        setServedCached(done.cached === true);
      } else if (!streamFailed) {
        setError('AI unavailable — the brief stream ended unexpectedly.');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(
          err instanceof ApiError && err.status === 503
            ? 'AI unavailable — the brief service is temporarily down. Patient data above is unaffected.'
            : err instanceof ApiError
              ? `AI unavailable (${err.message})`
              : 'AI unavailable — failed to generate the brief.',
        );
      }
    } finally {
      if (mountedRef.current) {
        setStreaming(false);
        setStatus(null);
      }
    }
  }

  return (
    <div className="flex flex-col gap-3" data-testid="clinician-brief-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">AI-generated draft — verify against patient data</p>
        {streaming ? (
          <button
            type="button"
            onClick={cancel}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
          >
            Cancel
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void generate()}
            disabled={!accessToken}
            className="rounded-md border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-50 disabled:opacity-50"
          >
            {brief ? 'Regenerate' : 'Generate'}
          </button>
        )}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          {error}
        </div>
      ) : null}

      {streaming ? (
        <div className="flex flex-col gap-2">
          {status ? (
            <div role="status" className="flex items-center gap-2 text-xs text-slate-500">
              <Spinner />
              {status}
            </div>
          ) : null}
          <div className="whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm leading-relaxed text-slate-800">
            {streamedText}
            <span aria-hidden className="animate-pulse text-teal-600">
              ▍
            </span>
          </div>
        </div>
      ) : brief ? (
        <div className="animate-fade-in">
          <div className="whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm leading-relaxed text-slate-800">
            {brief.brief}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            model {brief.model} · generated {formatDateTime(brief.generated_at)}
            {servedCached ? ' · served from cache' : ''}
          </p>
        </div>
      ) : !error ? (
        <p className="text-sm text-slate-500">
          No brief generated yet — summarise adherence, ROM and recent alerts into a review draft.
        </p>
      ) : null}
    </div>
  );
}
