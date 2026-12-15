'use client';

/**
 * Sessions table: date, exercise, reps completed/target, valid-rep % —
 * plus expandable drill-down rows. Expanding a row lazily fetches
 * `GET /sessions/{id}` once and shows per-rep peak-angle bars, form
 * violations, pain before→after, duration and ROM.
 */
import { Fragment, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { SkeletonRows } from '@/components/feedback';
import { RecordingReplay } from '@/components/recording-replay';
import { SessionNotes } from '@/components/session-notes';
import { SessionTelemetry } from '@/components/session-telemetry';
import { ApiError, api } from '@/lib/client';
import { formatDateTime, sessionCompletedReps, sessionTargetReps, validRepPct } from '@/lib/format';
import type { PainPoint, RepResultOut, SessionOut, SessionTelemetryOut } from '@/lib/types';

const COL_COUNT = 6;

type DetailState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; session: SessionOut; telemetry: SessionTelemetryOut | null };

/** Best-effort label for one rep violation entry (shape is server-defined). */
function violationLabel(violation: unknown): string {
  if (typeof violation === 'string') return violation;
  if (violation !== null && typeof violation === 'object') {
    const v = violation as Record<string, unknown>;
    for (const key of ['message', 'code', 'type', 'rule']) {
      if (typeof v[key] === 'string') return String(v[key]);
    }
    return JSON.stringify(violation);
  }
  return String(violation);
}

function durationLabel(session: SessionOut): string {
  if (!session.ended_at) return '—';
  const ms = new Date(session.ended_at).getTime() - new Date(session.started_at).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const minutes = Math.round(ms / 60000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function romLabel(session: SessionOut): string {
  const fromSummary = session.summary?.peakAngleDeg;
  if (typeof fromSummary === 'number') return `${fromSummary}°`;
  const angles = session.rep_results
    .map((r) => r.peak_angle)
    .filter((a): a is number => typeof a === 'number');
  return angles.length > 0 ? `${Math.max(...angles)}°` : '—';
}

function painForSession(
  painPoints: PainPoint[],
  sessionId: string,
  timing: 'before' | 'after',
): PainPoint | null {
  let best: PainPoint | null = null;
  for (const point of painPoints) {
    if (point.session_id !== sessionId || point.timing !== timing) continue;
    if (best === null || point.recorded_at > best.recorded_at) best = point;
  }
  return best;
}

/** "4" or "4 (right knee)" — `location` is optional on pain entries. */
function painPointLabel(point: PainPoint | null): string {
  if (point === null) return '—';
  return point.location ? `${point.score} (${point.location})` : String(point.score);
}

function RepRow({ rep, maxAngle }: { rep: RepResultOut; maxAngle: number }) {
  const pct =
    rep.peak_angle !== null && maxAngle > 0
      ? Math.min(100, Math.round((100 * rep.peak_angle) / maxAngle))
      : 0;
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        <span className="w-12 shrink-0 text-xs tabular-nums text-slate-500">
          rep {rep.rep_index + 1}
        </span>
        <div className="h-2.5 flex-1 rounded-full bg-slate-100">
          <div
            className={`h-2.5 rounded-full transition-[width] duration-500 ease-out ${
              rep.valid ? 'bg-teal-500' : 'bg-amber-400'
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="w-14 shrink-0 text-right text-xs tabular-nums text-slate-600">
          {rep.peak_angle !== null ? `${rep.peak_angle}°` : '—'}
        </span>
        {!rep.valid ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
            invalid
          </span>
        ) : null}
      </div>
      {rep.violations.length > 0 ? (
        <ul className="ml-14 flex flex-col gap-0.5">
          {rep.violations.map((v, i) => (
            <li key={i} className="text-[11px] text-amber-700">
              ⚠ {violationLabel(v)}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SessionDetail({
  session,
  telemetry,
  painPoints,
}: {
  session: SessionOut;
  telemetry: SessionTelemetryOut | null;
  painPoints: PainPoint[];
}) {
  const before = painForSession(painPoints, session.id, 'before');
  const after = painForSession(painPoints, session.id, 'after');
  const reps = [...session.rep_results].sort((a, b) => a.rep_index - b.rep_index);
  const maxAngle = Math.max(180, ...reps.map((r) => r.peak_angle ?? 0));

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-4">
        {/* Phase 6: verdict-first telemetry (graceful when absent) ------ */}
        <SessionTelemetry session={session} telemetry={telemetry} />

        <div>
          <h4 className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">
            Rep results
          </h4>
          {reps.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {reps.map((rep) => (
                <RepRow key={rep.id} rep={rep} maxAngle={maxAngle} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No per-rep data recorded.</p>
          )}
        </div>

        {/* Clinical notes — clinician-authored annotations on this
            session (hides quietly for roles without access). ---------- */}
        <SessionNotes sessionId={session.id} />
      </div>
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-slate-500">Duration</dt>
          <dd className="text-slate-800">{durationLabel(session)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-slate-500">Peak ROM</dt>
          <dd className="text-slate-800">{romLabel(session)}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-slate-500">Pain</dt>
          <dd className="text-slate-800">
            {before !== null || after !== null
              ? `${painPointLabel(before)} → ${painPointLabel(after)}`
              : 'not recorded'}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-28 shrink-0 text-slate-500">Device</dt>
          <dd className="text-slate-800">
            {session.app_version ?? '—'}
            {session.model_variant ? ` · ${session.model_variant}` : ''}
          </dd>
        </div>
        {/* P6-T3 stick-figure replay — lazy, consented recordings only. */}
        <div className="pt-1">
          <RecordingReplay sessionId={session.id} />
        </div>
      </dl>
    </div>
  );
}

export function SessionsTable({
  sessions,
  exerciseNameForItem,
  painPoints = [],
}: {
  sessions: SessionOut[];
  /** Resolve a plan_item_id to a display name ("Seated Knee Extension"). */
  exerciseNameForItem: (planItemId: string | null) => string;
  /** Patient pain points, used for before→after pain in the drill-down. */
  painPoints?: PainPoint[];
}) {
  const { accessToken } = useAuth();
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState<Record<string, DetailState>>({});

  function toggle(sessionId: string) {
    const expanding = !expandedIds.has(sessionId);
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      return next;
    });

    // Lazily fetch the full session (rep results + summary) plus Phase 6
    // telemetry on first expand. Telemetry failure degrades to null — the
    // detail view still renders from the session row alone.
    if (expanding && accessToken && details[sessionId] === undefined) {
      setDetails((prev) => ({ ...prev, [sessionId]: { status: 'loading' } }));
      const token = accessToken;
      Promise.all([
        api.getSession(token, sessionId),
        api.getSessionTelemetry(token, sessionId).catch(() => null),
      ])
        .then(([session, telemetry]) => {
          setDetails((prev) => ({
            ...prev,
            [sessionId]: { status: 'ready', session, telemetry },
          }));
        })
        .catch((err) => {
          setDetails((prev) => ({
            ...prev,
            [sessionId]: {
              status: 'error',
              message: err instanceof ApiError ? err.message : 'Failed to load session details',
            },
          }));
        });
    }
  }

  if (sessions.length === 0) {
    return <p className="text-sm text-slate-500">No sessions recorded yet.</p>;
  }

  return (
    // Bounded scroll region so the sticky header can engage on long lists.
    <div className="max-h-[28rem] overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th
              className="sticky top-0 z-10 w-8 bg-white py-2 pr-2 font-medium"
              aria-label="Expand"
            />
            <th className="sticky top-0 z-10 bg-white py-2 pr-4 font-medium">Date</th>
            <th className="sticky top-0 z-10 bg-white py-2 pr-4 font-medium">Exercise</th>
            <th className="sticky top-0 z-10 bg-white py-2 pr-4 font-medium">Reps</th>
            <th className="sticky top-0 z-10 bg-white py-2 pr-4 font-medium">Valid</th>
            <th className="sticky top-0 z-10 bg-white py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((session) => {
            const completed = sessionCompletedReps(session);
            const target = sessionTargetReps(session);
            const validPct = validRepPct(session.rep_results);
            const expanded = expandedIds.has(session.id);
            const detail = details[session.id];
            return (
              <Fragment key={session.id}>
                <tr className="border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50">
                  <td className="py-2 pr-2">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={`Session details for ${formatDateTime(session.started_at)}`}
                      onClick={() => toggle(session.id)}
                      className="rounded px-1.5 py-0.5 text-xs text-slate-500 transition-colors hover:bg-slate-100"
                    >
                      {expanded ? '▾' : '▸'}
                    </button>
                  </td>
                  <td className="py-2 pr-4 text-slate-700">{formatDateTime(session.started_at)}</td>
                  <td className="py-2 pr-4 text-slate-700">
                    {exerciseNameForItem(session.plan_item_id)}
                  </td>
                  <td className="py-2 pr-4 text-slate-700">
                    {completed !== null ? completed : '—'}
                    {target !== null ? ` / ${target}` : ''}
                  </td>
                  <td className="py-2 pr-4 text-slate-700">
                    {validPct !== null ? `${validPct}%` : '—'}
                  </td>
                  <td className="py-2">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        session.completed
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {session.completed ? 'completed' : 'incomplete'}
                    </span>
                  </td>
                </tr>
                {expanded ? (
                  <tr className="border-b border-slate-100 bg-slate-50/60 last:border-0">
                    <td colSpan={COL_COUNT} className="px-4 py-4">
                      {/* grid-rows expand animation; content unmounts on
                          collapse so collapsed rows leave the DOM entirely. */}
                      <div className="expandable" data-expanded="true">
                        <div className="expandable-inner">
                          {detail === undefined || detail.status === 'loading' ? (
                            <SkeletonRows label="Loading session details…" rows={4} />
                          ) : detail.status === 'error' ? (
                            <p role="alert" className="text-sm text-red-700">
                              {detail.message}
                            </p>
                          ) : (
                            <SessionDetail
                              session={detail.session}
                              telemetry={detail.telemetry}
                              painPoints={painPoints}
                            />
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
