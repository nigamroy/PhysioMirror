'use client';

/**
 * Printable patient report (`/patients/{id}/report`) — a clean,
 * print-optimised summary of the patient detail data for PDF export or
 * paper handover: header + plan period, adherence, per-exercise quality,
 * pain trend, recent fault groups and plan items. On screen it reuses the
 * dashboard's chart/table components; `@media print` rules in globals.css
 * strip the app chrome (nav/header marked `print:hidden`) and force a
 * white background.
 */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { useAuth } from '@/components/auth-provider';
import { CapabilityPanel } from '@/components/capability-panel';
import { ErrorBlock, LoadingBlock } from '@/components/feedback';
import { PainChart } from '@/components/pain-chart';
import { PlanCard } from '@/components/plan-card';
import { ApiError, api } from '@/lib/client';
import { adherenceWindow, exerciseName, formatDate, formatDateTime } from '@/lib/format';
import { faultLabel } from '@/lib/telemetry';
import type {
  AdherenceOut,
  ExerciseTemplateOut,
  FaultSeverity,
  FaultTrendItem,
  PainPoint,
  PatientOut,
  PlanOut,
  SessionOut,
} from '@/lib/types';

/** Fault-trends window summarised by the report. */
const REPORT_TREND_DAYS = 90;
const MAX_FAULT_GROUPS = 10;

const SEVERITY_BADGE: Record<FaultSeverity, string> = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  info: 'bg-sky-100 text-sky-800',
};

interface ReportData {
  patient: PatientOut;
  plan: PlanOut | null;
  sessions: SessionOut[];
  painPoints: PainPoint[];
  templates: ExerciseTemplateOut[];
  adherence: AdherenceOut | null;
  faultItems: FaultTrendItem[];
}

function ReportSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="break-inside-avoid">
      <h2 className="mb-2 border-b border-slate-200 pb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function PatientReportPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { accessToken } = useAuth();

  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    const token = accessToken;
    let cancelled = false;

    async function load() {
      try {
        const { from, to } = adherenceWindow();
        const [patient, plan, sessions, painPoints, templates, trends] = await Promise.all([
          api.getPatient(token, patientId),
          api.getActivePlan(token, patientId),
          api.listSessions(token, { patientId }),
          api.painTrend(token, patientId),
          api.listExerciseTemplates(token),
          api.getFaultTrends(token, patientId, REPORT_TREND_DAYS),
        ]);
        let adherence: AdherenceOut | null = null;
        try {
          adherence = await api.adherence(token, patientId, from, to);
        } catch {
          adherence = null;
        }
        if (cancelled) return;
        setData({
          patient,
          plan,
          sessions,
          painPoints,
          templates,
          adherence,
          faultItems: trends.items,
        });
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load the report');
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken, patientId]);

  const templateMap = useMemo(() => new Map((data?.templates ?? []).map((t) => [t.id, t])), [data]);

  /** plan_item_id → exercise key (template `key`), matching telemetry rows. */
  const itemKeyById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.plan?.items ?? []) {
      const key = templateMap.get(item.exercise_template_id)?.key;
      if (key) map.set(item.id, key);
    }
    return map;
  }, [data, templateMap]);

  /** exercise key → display name via the template catalogue. */
  const nameByExerciseKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of data?.templates ?? []) {
      map.set(t.key, exerciseName(t));
    }
    return map;
  }, [data]);

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <Link href={`/patients/${patientId}`} className="text-sm text-teal-700 hover:underline">
          ← Back to patient
        </Link>
        <ErrorBlock message={error} />
      </div>
    );
  }
  if (!data) return <LoadingBlock label="Loading report…" />;

  const { patient, plan, sessions, painPoints, adherence, faultItems } = data;
  const { from, to } = adherenceWindow();
  const latestPain = painPoints.reduce<PainPoint | null>(
    (best, p) => (best === null || p.recorded_at > best.recorded_at ? p : best),
    null,
  );
  const faultGroups = [...faultItems].sort((a, b) => b.count - a.count).slice(0, MAX_FAULT_GROUPS);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 print:max-w-none">
      {/* screen-only toolbar ------------------------------------------- */}
      <div className="flex items-center justify-between gap-3 print:hidden">
        <Link href={`/patients/${patientId}`} className="text-sm text-teal-700 hover:underline">
          ← Back to patient
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600"
        >
          Print / Save as PDF
        </button>
      </div>

      <article className="flex flex-col gap-6 rounded-lg border border-slate-200 bg-white p-6 shadow-sm sm:p-8 print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {/* header ------------------------------------------------------ */}
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">
              Patient report — {patient.email}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Plan period:{' '}
              {plan
                ? `${formatDate(plan.start_date)} → ${plan.end_date ? formatDate(plan.end_date) : 'ongoing'}`
                : 'no active plan'}
            </p>
            {patient.profile?.surgery_type ? (
              <p className="text-sm text-slate-600">
                {patient.profile.surgery_type}
                {patient.profile.surgery_date
                  ? ` · ${formatDate(patient.profile.surgery_date)}`
                  : ''}
              </p>
            ) : null}
          </div>
          <p className="text-xs text-slate-500">
            Generated {formatDateTime(new Date().toISOString())}
          </p>
        </header>

        {/* adherence ---------------------------------------------------- */}
        <ReportSection title="Adherence summary">
          {adherence !== null ? (
            <p className="text-sm text-slate-800">
              {adherence.completed_sessions} of {adherence.planned_sessions} planned sessions
              completed ({Math.round(adherence.adherence_pct)}%) between{' '}
              {formatDate(adherence.from_date)} and {formatDate(adherence.to_date)}.{' '}
              {sessions.length} session{sessions.length === 1 ? '' : 's'} recorded in total.
            </p>
          ) : (
            <p className="text-sm text-slate-500">
              No adherence data for the current window ({formatDate(from)} → {formatDate(to)}).
            </p>
          )}
        </ReportSection>

        {/* per-exercise quality ---------------------------------------- */}
        <ReportSection title="Per-exercise quality">
          <CapabilityPanel
            patientId={patientId}
            sessions={sessions}
            exerciseKeyForItem={(id) => (id ? (itemKeyById.get(id) ?? null) : null)}
            exerciseNameForKey={(key) =>
              nameByExerciseKey.get(key) ??
              key
                .split(/[_-]+/)
                .filter(Boolean)
                .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(' ')
            }
          />
        </ReportSection>

        {/* pain trend --------------------------------------------------- */}
        <ReportSection title="Pain trend">
          {latestPain !== null ? (
            <p className="mb-3 text-sm text-slate-800">
              {painPoints.length} entr{painPoints.length === 1 ? 'y' : 'ies'} recorded. Latest:{' '}
              {latestPain.score}/10 ({latestPain.timing}
              {latestPain.location ? `, ${latestPain.location}` : ''}) on{' '}
              {formatDateTime(latestPain.recorded_at)}.
            </p>
          ) : null}
          <PainChart points={painPoints} />
        </ReportSection>

        {/* recent fault groups ------------------------------------------ */}
        <ReportSection title={`Recent fault groups (last ${REPORT_TREND_DAYS} days)`}>
          {faultGroups.length === 0 ? (
            <p className="text-sm text-slate-500">No form faults recorded in this window.</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="py-1.5 pr-4 font-medium">Exercise</th>
                  <th className="py-1.5 pr-4 font-medium">Fault</th>
                  <th className="py-1.5 pr-4 font-medium">Severity</th>
                  <th className="py-1.5 pr-4 font-medium">Count</th>
                  <th className="py-1.5 font-medium">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {faultGroups.map((item) => (
                  <tr
                    key={`${item.exercise_id}:${item.fault_key}`}
                    className="border-b border-slate-100 last:border-0"
                  >
                    <td className="py-1.5 pr-4 text-slate-800">
                      {nameByExerciseKey.get(item.exercise_id) ?? item.exercise_id}
                    </td>
                    <td className="py-1.5 pr-4 text-slate-700">{faultLabel(item.fault_key)}</td>
                    <td className="py-1.5 pr-4">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${SEVERITY_BADGE[item.severity]}`}
                      >
                        {item.severity}
                      </span>
                    </td>
                    <td className="py-1.5 pr-4 tabular-nums text-slate-700">
                      {item.count} across {item.sessions_affected} session
                      {item.sessions_affected === 1 ? '' : 's'}
                    </td>
                    <td className="py-1.5 text-xs text-slate-500">
                      {formatDateTime(item.last_occurred_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </ReportSection>

        {/* plan items --------------------------------------------------- */}
        <ReportSection title="Current plan items">
          {plan ? (
            <PlanCard plan={plan} templates={templateMap} />
          ) : (
            <p className="text-sm text-slate-500">No active plan.</p>
          )}
        </ReportSection>

        <footer className="border-t border-slate-200 pt-3 text-[11px] text-slate-400">
          PhysioMirror — research prototype, not a certified medical device. Derived metrics only;
          no raw video or landmarks leave the device.
        </footer>
      </article>
    </div>
  );
}
