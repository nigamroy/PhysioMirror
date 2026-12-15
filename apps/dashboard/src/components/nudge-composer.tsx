'use client';

/**
 * "Send encouragement" composer on the patient detail page — a small
 * popover with a kind selector (encouragement / check-in / form tip),
 * preset message chips, and a free-text field (≤500 chars). Posts to
 * `POST /patients/{id}/nudges` with a `client_request_id`; 403/422
 * surface as inline errors.
 */
import { useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import type { NudgeKind } from '@/lib/types';

const MAX_BODY = 500;

const KIND_OPTIONS: { id: NudgeKind; label: string }[] = [
  { id: 'encouragement', label: 'Encouragement' },
  { id: 'check_in', label: 'Check-in' },
  { id: 'form_tip', label: 'Form tip' },
];

/** Starter text per kind — generic coaching copy, never clinical advice. */
const PRESETS: Record<NudgeKind, string[]> = {
  encouragement: [
    'Great work — every session counts.',
    'You are making steady progress. Keep it up!',
  ],
  check_in: [
    'Checking in — how are you feeling after your sessions this week?',
    'How is the plan going? Anything sore or difficult?',
  ],
  form_tip: [
    'Tip: move slowly and focus on form — quality over speed.',
    'Tip: follow the on-screen cues for the target range.',
  ],
};

export function NudgeComposer({ patientId }: { patientId: string }) {
  const { accessToken } = useAuth();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<NudgeKind>('encouragement');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function send() {
    const text = body.trim();
    if (!accessToken || text === '' || sending) return;
    setSending(true);
    setError(null);
    setNotice(null);
    try {
      await api.sendNudge(accessToken, patientId, {
        body: text,
        kind,
        client_request_id: crypto.randomUUID(),
      });
      setBody('');
      setNotice('Nudge sent.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to send the nudge');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="rounded-md border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50"
      >
        Send encouragement
      </button>

      {open ? (
        <div className="absolute right-0 z-20 mt-1 w-80 rounded-md border border-slate-200 bg-white p-4 shadow-lg">
          <div className="flex flex-col gap-3">
            <div role="group" aria-label="Nudge kind" className="flex flex-wrap gap-1.5">
              {KIND_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={kind === option.id}
                  onClick={() => setKind(option.id)}
                  className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                    kind === option.id
                      ? 'border-teal-600 bg-teal-50 text-teal-800'
                      : 'border-slate-300 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESETS[kind].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setBody(preset);
                    setError(null);
                  }}
                  className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 transition hover:bg-slate-100"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div>
              <textarea
                aria-label="Nudge message"
                rows={3}
                maxLength={MAX_BODY}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Write a short message…"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-800"
              />
              <p className="mt-0.5 text-right text-[11px] text-slate-400">
                {body.length}/{MAX_BODY}
              </p>
            </div>

            {notice !== null ? (
              <p
                role="status"
                className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800"
              >
                {notice}
              </p>
            ) : null}
            {error !== null ? (
              <p role="alert" className="text-xs text-red-700">
                {error}
              </p>
            ) : null}

            <button
              type="button"
              disabled={sending || body.trim() === ''}
              onClick={() => void send()}
              className="self-start rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600 disabled:opacity-50"
            >
              {sending ? 'Sending…' : 'Send nudge'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
