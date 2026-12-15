'use client';

/**
 * "Apply protocol" panel on the plan edit page — the clinician picks a
 * protocol template and applies its week-by-week schedule to the current
 * plan via `POST /plans/{id}/apply-protocol`.
 *
 * Clinician-only: the panel renders nothing for other roles, and hides
 * quietly on a 403/404 (role mismatch / endpoint not yet deployed).
 * Protocols with `clinician_reviewed: false` carry an amber "clinician
 * review required" badge — this dashboard is a research prototype, so
 * unreviewed values are never presented as clinical advice.
 */
import { useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import { exerciseName } from '@/lib/format';
import type { ExerciseTemplateOut, PlanOut, ProtocolTemplateOut } from '@/lib/types';

/** Readable exercise name for a protocol item, falling back to the raw
 * template key when the exercise catalogue doesn't know it. */
function itemLabel(key: string, byKey: Map<string, ExerciseTemplateOut>): string {
  const template = byKey.get(key);
  return template ? exerciseName(template) : key;
}

export function ProtocolPanel({
  planId,
  templates,
  onApplied,
}: {
  planId: string;
  /** Exercise templates already loaded by the page — used to render
   * readable names for the `exercise_template_key`s in a preview. */
  templates: ExerciseTemplateOut[];
  /** Called with the updated plan after a successful apply. */
  onApplied?: (plan: PlanOut) => void;
}) {
  const { accessToken, me } = useAuth();
  const isClinician = me?.user.role === 'clinician';

  const [protocols, setProtocols] = useState<ProtocolTemplateOut[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 403/404 → hide the panel entirely rather than show a scary error. */
  const [hidden, setHidden] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const templateByKey = useMemo(() => new Map(templates.map((t) => [t.key, t])), [templates]);

  useEffect(() => {
    if (!accessToken || !isClinician) return;
    let cancelled = false;
    api
      .listProtocolTemplates(accessToken)
      .then((rows) => {
        if (!cancelled) setProtocols(rows);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 403 || err.status === 404)) {
          setHidden(true);
        } else {
          setLoadError(err instanceof ApiError ? err.message : 'Failed to load protocols');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, isClinician]);

  async function apply(protocol: ProtocolTemplateOut) {
    if (!accessToken || applying) return;
    setApplying(true);
    setApplyError(null);
    setNotice(null);
    try {
      const updated = await api.applyProtocol(accessToken, planId, {
        protocol_template_id: protocol.id,
        client_request_id: crypto.randomUUID(),
      });
      setNotice(`Protocol “${protocol.name}” applied — the plan now follows its schedule.`);
      onApplied?.(updated);
    } catch (err) {
      // 422 detail names the unknown exercise keys — show it verbatim.
      setApplyError(err instanceof ApiError ? err.message : 'Failed to apply the protocol');
    } finally {
      setApplying(false);
    }
  }

  if (!isClinician || hidden) return null;

  return (
    <div className="flex flex-col gap-3">
      {notice ? (
        <p
          role="status"
          className="rounded-md border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-800"
        >
          {notice}
        </p>
      ) : null}

      {loadError !== null ? (
        <p className="text-sm text-red-700">{loadError}</p>
      ) : protocols === null ? (
        <p className="text-sm text-slate-500">Loading protocol templates…</p>
      ) : protocols.length === 0 ? (
        <p className="text-sm text-slate-500">No protocol templates available.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {protocols.map((protocol) => {
            const expanded = expandedId === protocol.id;
            return (
              <li
                key={protocol.id}
                data-testid={`protocol-${protocol.id}`}
                className="rounded-md border border-slate-200 px-4 py-3"
              >
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedId(expanded ? null : protocol.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-slate-800">{protocol.name}</span>
                    <span className="inline-flex items-center rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
                      {protocol.indication}
                    </span>
                    <span className="text-xs text-slate-500">
                      {protocol.weeks.length} week{protocol.weeks.length === 1 ? '' : 's'}
                    </span>
                    {!protocol.clinician_reviewed ? (
                      <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                        clinician review required
                      </span>
                    ) : null}
                  </span>
                  <span className="text-xs font-medium text-teal-700">
                    {expanded ? 'Hide preview' : 'Preview'}
                  </span>
                </button>

                {expanded ? (
                  <div className="mt-3 flex flex-col gap-3 border-t border-slate-100 pt-3">
                    {protocol.weeks.map((week) => (
                      <div key={week.week}>
                        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Week {week.week}
                        </p>
                        <ul className="flex flex-col gap-0.5">
                          {week.items.map((item, index) => (
                            <li key={index} className="text-sm text-slate-700">
                              <span className="font-medium text-slate-800">
                                {itemLabel(item.exercise_template_key, templateByKey)}
                              </span>
                              {` — ${item.sets} × ${item.reps} · hold ${item.hold_seconds}s · ${item.frequency_per_day}×/day`}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}

                    {applyError !== null ? (
                      <p
                        role="alert"
                        className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800"
                      >
                        {applyError}
                      </p>
                    ) : null}

                    <button
                      type="button"
                      disabled={applying}
                      onClick={() => void apply(protocol)}
                      className="self-start rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600 disabled:opacity-50"
                    >
                      {applying ? 'Applying…' : 'Apply to plan'}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
