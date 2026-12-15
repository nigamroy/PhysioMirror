'use client';

/**
 * Adherence-vs-capability separation (Sanchalan P6-T6 area).
 *
 * Adherence ("did the sessions") is already covered by the adherence badge
 * and the sessions table — this panel is only about HOW WELL sessions were
 * performed: per-exercise mean rep quality (from per-session telemetry)
 * and ranked form faults (from the fault-trends endpoint). Missed sessions
 * never lower a score here.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { useAuth } from '@/components/auth-provider';
import { faultLabel, worstFaultSeverity } from '@/lib/telemetry';
import { ApiError, api } from '@/lib/client';
import type { FaultSeverity, FaultTrendItem, SessionOut, SessionTelemetryOut } from '@/lib/types';

/** Cap on per-session telemetry fetches — the most recent sessions carry
 * the current capability signal anyway. */
const MAX_QUALITY_SESSIONS = 15;

/** Trailing-window presets for the fault-trends fetch (`days` param). */
const TREND_WINDOWS = [7, 30, 90] as const;

const SEVERITY_BADGE: Record<FaultSeverity, string> = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  info: 'bg-sky-100 text-sky-800',
};

interface ExerciseCapability {
  exerciseKey: string;
  /** Mean rep quality 0–100 across scored sessions; null when unscored. */
  meanQuality: number | null;
  /** Quality per session, oldest → newest (sparkline). */
  qualitySeries: number[];
  faults: number;
  sessionsAffected: number;
  worstSeverity: FaultSeverity | null;
  topFaultLabel: string | null;
  lastOccurredAt: string | null;
}

function qualityColor(score: number | null): string {
  if (score === null) return 'text-slate-400';
  if (score >= 80) return 'text-emerald-700';
  if (score >= 50) return 'text-amber-700';
  return 'text-red-700';
}

/** Tiny inline sparkline of per-session mean quality (0–100 domain). */
function QualitySparkline({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="text-xs text-slate-300">—</span>;
  const w = 72;
  const h = 20;
  const step = w / (values.length - 1);
  const pts = values
    .map(
      (v, i) =>
        `${(i * step).toFixed(1)},${(h - (Math.min(100, Math.max(0, v)) / 100) * h).toFixed(1)}`,
    )
    .join(' ');
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className="inline-block align-middle"
      aria-hidden
    >
      <polyline points={pts} fill="none" stroke="#0d9488" strokeWidth={1.5} />
    </svg>
  );
}

function buildCapability(
  trendItems: FaultTrendItem[],
  quality: Map<string, number[]>,
): ExerciseCapability[] {
  const blank = (key: string): ExerciseCapability => ({
    exerciseKey: key,
    meanQuality: null,
    qualitySeries: [],
    faults: 0,
    sessionsAffected: 0,
    worstSeverity: null,
    topFaultLabel: null,
    lastOccurredAt: null,
  });
  const topCountByKey = new Map<string, number>();

  const byExercise = new Map<string, ExerciseCapability>();
  for (const item of trendItems) {
    const entry = byExercise.get(item.exercise_id) ?? blank(item.exercise_id);
    entry.faults += item.count;
    entry.sessionsAffected += item.sessions_affected;
    entry.worstSeverity = worstFaultSeverity(
      [entry.worstSeverity, item.severity].filter((s): s is FaultSeverity => s !== null),
    );
    if (item.count > (topCountByKey.get(item.exercise_id) ?? 0)) {
      topCountByKey.set(item.exercise_id, item.count);
      entry.topFaultLabel = faultLabel(item.fault_key);
    }
    if (entry.lastOccurredAt === null || item.last_occurred_at > entry.lastOccurredAt) {
      entry.lastOccurredAt = item.last_occurred_at;
    }
    byExercise.set(item.exercise_id, entry);
  }
  // Merge quality data (exercises with scores but no faults still appear).
  for (const [key, series] of quality) {
    const entry = byExercise.get(key) ?? blank(key);
    entry.qualitySeries = series;
    entry.meanQuality =
      series.length > 0 ? series.reduce((a, b) => a + b, 0) / series.length : null;
    byExercise.set(key, entry);
  }
  return [...byExercise.values()].sort((a, b) => b.faults - a.faults);
}

export function CapabilityPanel({
  patientId,
  sessions,
  exerciseKeyForItem,
  exerciseNameForKey,
}: {
  patientId: string;
  /** Range-filtered sessions — used for per-session quality telemetry. */
  sessions: SessionOut[];
  /** plan_item_id → exercise key (template key, e.g. 'heel_slide'). */
  exerciseKeyForItem: (planItemId: string | null) => string | null;
  /** exercise key → display name. */
  exerciseNameForKey: (key: string) => string;
}) {
  const { accessToken } = useAuth();
  /** Fault-trends window — the panel owns this; the page-level date range
   * only filters the sessions used for rep-quality telemetry. */
  const [trendDays, setTrendDays] = useState<number>(30);
  const [trends, setTrends] = useState<FaultTrendItem[] | null>(null);
  const [quality, setQuality] = useState<Map<string, number[]> | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Fault trends — one request per window change.
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    api
      .getFaultTrends(accessToken, patientId, trendDays)
      .then((out) => {
        if (!cancelled) setTrends(out.items);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load fault trends');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, patientId, trendDays]);

  // Per-exercise mean quality — telemetry for the most recent sessions.
  const sessionIds = useMemo(
    () =>
      [...sessions]
        .sort((a, b) => b.started_at.localeCompare(a.started_at))
        .slice(0, MAX_QUALITY_SESSIONS),
    [sessions],
  );
  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    const token = accessToken;
    // Empty sessionIds → Promise.all([]) resolves to an empty map.
    Promise.all(
      sessionIds.map((s) =>
        api
          .getSessionTelemetry(token, s.id)
          .then((t): [SessionOut, SessionTelemetryOut] | null => [s, t])
          .catch(() => null),
      ),
    ).then((results) => {
      if (cancelled) return;
      const map = new Map<string, number[]>();
      // Chronological order for the sparkline.
      const ordered = results.filter((r): r is [SessionOut, SessionTelemetryOut] => r !== null);
      ordered.sort((a, b) => a[0].started_at.localeCompare(b[0].started_at));
      for (const [session, telemetry] of ordered) {
        if (telemetry.rep_scores.length === 0) continue;
        const key = exerciseKeyForItem(session.plan_item_id);
        if (key === null) continue;
        const mean =
          telemetry.rep_scores.reduce((sum, r) => sum + r.quality_score, 0) /
          telemetry.rep_scores.length;
        const series = map.get(key) ?? [];
        series.push(mean);
        map.set(key, series);
      }
      setQuality(map);
    });
    return () => {
      cancelled = true;
    };
    // exerciseKeyForItem identity changes each render — keyed by sessions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, sessionIds]);

  const rows = useMemo(
    () => buildCapability(trends ?? [], quality ?? new Map()),
    [trends, quality],
  );

  let content: ReactNode;
  if (error) {
    content = <p className="text-sm text-red-700">{error}</p>;
  } else if (trends === null || quality === null) {
    content = <p className="py-4 text-sm text-slate-500">Loading capability data…</p>;
  } else if (rows.length === 0) {
    content = (
      <p className="text-sm text-slate-500">
        No scored sessions in this window — capability appears once telemetry uploads.
      </p>
    );
  } else {
    content = (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="py-2 pr-4 font-medium">Exercise</th>
              <th className="py-2 pr-4 font-medium">Mean quality</th>
              <th className="py-2 pr-4 font-medium">Trend</th>
              <th className="py-2 pr-4 font-medium">Faults</th>
              <th className="py-2 pr-4 font-medium">Top fault</th>
              <th className="py-2 font-medium">Last seen</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.exerciseKey} className="border-b border-slate-100 last:border-0">
                <td className="py-2 pr-4 text-slate-800">{exerciseNameForKey(row.exerciseKey)}</td>
                <td className={`py-2 pr-4 tabular-nums ${qualityColor(row.meanQuality)}`}>
                  {row.meanQuality !== null ? `${Math.round(row.meanQuality)}` : '—'}
                </td>
                <td className="py-2 pr-4">
                  <QualitySparkline values={row.qualitySeries} />
                </td>
                <td className="py-2 pr-4 text-slate-700">
                  {row.faults > 0 ? (
                    <>
                      {row.worstSeverity !== null ? (
                        <span
                          className={`mr-1.5 inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${SEVERITY_BADGE[row.worstSeverity]}`}
                        >
                          {row.worstSeverity}
                        </span>
                      ) : null}
                      <span className="tabular-nums">
                        {row.faults} across {row.sessionsAffected} session
                        {row.sessionsAffected === 1 ? '' : 's'}
                      </span>
                    </>
                  ) : (
                    <span className="text-slate-400">none</span>
                  )}
                </td>
                <td className="py-2 pr-4 text-slate-700">{row.topFaultLabel ?? '—'}</td>
                <td className="py-2 text-xs text-slate-500">
                  {row.lastOccurredAt !== null
                    ? new Date(row.lastOccurredAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                      })
                    : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-slate-400">
          Capability only — adherence (sessions done vs planned) is shown above; a missed session
          never lowers these scores.
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Fault-trends window presets — component state, refetches on
          change (independent of the page-level date range). ----------- */}
      <div role="group" aria-label="Fault window" className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-slate-500">Fault window</span>
        {TREND_WINDOWS.map((window) => (
          <button
            key={window}
            type="button"
            aria-pressed={trendDays === window}
            onClick={() => setTrendDays(window)}
            className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
              trendDays === window
                ? 'border-teal-600 bg-teal-50 text-teal-800'
                : 'border-slate-300 text-slate-600 hover:bg-slate-100'
            }`}
          >
            {window} days
          </button>
        ))}
      </div>
      {content}
    </div>
  );
}
