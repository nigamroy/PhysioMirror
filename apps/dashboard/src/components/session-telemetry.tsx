'use client';

/**
 * Phase 6 telemetry surface for the session drill-down (P6-T1/T4/T5):
 * verdict-first summary line, per-rep quality strip, grouped form faults,
 * and tracking quality. Renders only when telemetry or legacy rep data
 * exists — pre-telemetry sessions get a quiet empty note.
 */
import { useMemo, useState } from 'react';

import {
  computeVerdict,
  groupFaults,
  qualityTone,
  trackingQuality,
  type SessionVerdict,
} from '@/lib/telemetry';
import type { FaultSeverity, SessionOut, SessionTelemetryOut } from '@/lib/types';

const VERDICT_STYLES: Record<SessionVerdict['tone'], string> = {
  good: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  attention: 'border-amber-300 bg-amber-50 text-amber-900',
  concern: 'border-red-300 bg-red-50 text-red-900',
};

const SEVERITY_BADGE: Record<FaultSeverity, string> = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  info: 'bg-sky-100 text-sky-800',
};

const QUALITY_BAR: Record<ReturnType<typeof qualityTone>, string> = {
  good: 'bg-emerald-500',
  ok: 'bg-amber-400',
  poor: 'bg-red-400',
};

function VerdictLine({ verdict }: { verdict: SessionVerdict }) {
  return (
    <p
      data-testid="session-verdict"
      className={`rounded-md border px-3 py-2 text-sm font-medium ${VERDICT_STYLES[verdict.tone]}`}
    >
      {verdict.line}
    </p>
  );
}

/** Small quality bar per rep; uncounted reps render hollow/slated. */
function RepQualityStrip({
  repScores,
  selectedRep,
  onSelectRep,
}: {
  repScores: SessionTelemetryOut['rep_scores'];
  selectedRep: number | null;
  onSelectRep: (repIndex: number | null) => void;
}) {
  const sorted = useMemo(
    () => [...repScores].sort((a, b) => a.rep_index - b.rep_index),
    [repScores],
  );
  if (sorted.length === 0) return null;
  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
        Rep quality
      </h4>
      <div className="flex flex-wrap items-end gap-1" aria-label="Rep quality scores">
        {sorted.map((rep) => {
          const height = 8 + Math.round((Math.max(0, Math.min(100, rep.quality_score)) / 100) * 20);
          const selected = selectedRep === rep.rep_index;
          return (
            <button
              key={rep.rep_index}
              type="button"
              aria-pressed={selected}
              aria-label={`Rep ${rep.rep_index + 1}: quality ${Math.round(rep.quality_score)}${rep.counted ? '' : ', not counted'}`}
              title={`rep ${rep.rep_index + 1} — quality ${Math.round(rep.quality_score)}${rep.counted ? '' : ' (not counted)'}`}
              onClick={() => onSelectRep(selected ? null : rep.rep_index)}
              className={`flex w-5 items-end rounded-sm border transition-colors ${
                selected ? 'border-teal-600 ring-1 ring-teal-500' : 'border-transparent'
              }`}
            >
              <span
                className={`w-full rounded-sm ${
                  rep.counted
                    ? QUALITY_BAR[qualityTone(rep.quality_score)]
                    : 'border border-dashed border-slate-400 bg-slate-200'
                }`}
                style={{ height }}
              />
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-[11px] text-slate-400">
        tap a bar to filter faults by rep — hollow bars were not counted
      </p>
    </div>
  );
}

function FaultList({
  telemetry,
  repFilter,
}: {
  telemetry: SessionTelemetryOut;
  repFilter: number | null;
}) {
  const groups = useMemo(() => {
    const faults =
      repFilter === null
        ? telemetry.faults
        : telemetry.faults.filter((f) => f.rep_index === repFilter);
    return groupFaults(faults);
  }, [telemetry, repFilter]);

  return (
    <div>
      <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">
        Form faults{repFilter !== null ? ` — rep ${repFilter + 1}` : ''}
      </h4>
      {groups.length === 0 ? (
        <p className="text-sm text-slate-500">
          {repFilter === null
            ? 'No form faults recorded.'
            : 'No form faults recorded for this rep.'}
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {groups.map((group) => (
            <li key={group.fault_key} className="flex flex-wrap items-center gap-2 text-sm">
              <span
                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${SEVERITY_BADGE[group.severity]}`}
              >
                {group.severity}
              </span>
              <span className="text-slate-800">{group.label}</span>
              <span className="text-xs tabular-nums text-slate-500">×{group.count}</span>
              {group.repIndexes.length > 0 ? (
                <span className="text-[11px] text-slate-400">
                  reps {group.repIndexes.map((i) => i + 1).join(', ')}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SessionTelemetry({
  session,
  telemetry,
}: {
  session: SessionOut;
  /** null when the telemetry fetch failed / session predates telemetry. */
  telemetry: SessionTelemetryOut | null;
}) {
  const [repFilter, setRepFilter] = useState<number | null>(null);

  const verdict = useMemo(() => computeVerdict(session, telemetry), [session, telemetry]);
  const tracking = useMemo(() => trackingQuality(session, telemetry), [session, telemetry]);
  const hasTelemetry =
    telemetry !== null && (telemetry.faults.length > 0 || telemetry.rep_scores.length > 0);

  if (verdict === null && !hasTelemetry) {
    return (
      <p className="text-sm text-slate-500">
        No telemetry recorded for this session (pre-telemetry upload).
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {verdict !== null ? <VerdictLine verdict={verdict} /> : null}

      {tracking.episodes !== null || tracking.dropoutPct !== null ? (
        <p className="text-xs text-slate-500" data-testid="tracking-quality">
          {tracking.episodes !== null ? `tracking lost ×${tracking.episodes}` : null}
          {tracking.episodes !== null && tracking.dropoutPct !== null ? ' · ' : null}
          {tracking.dropoutPct !== null
            ? `pose lost ~${Math.round(tracking.dropoutPct)}% of session`
            : null}
        </p>
      ) : null}

      {telemetry !== null && telemetry.rep_scores.length > 0 ? (
        <RepQualityStrip
          repScores={telemetry.rep_scores}
          selectedRep={repFilter}
          onSelectRep={setRepFilter}
        />
      ) : null}

      {telemetry !== null ? <FaultList telemetry={telemetry} repFilter={repFilter} /> : null}
    </div>
  );
}
