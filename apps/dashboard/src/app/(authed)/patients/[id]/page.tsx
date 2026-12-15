'use client';

/**
 * Patient detail: profile summary, active plan, sessions table, ROM + pain
 * trend charts, and the alerts inbox with acknowledge actions.
 */
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';

import { AlertsPanel } from '@/components/alerts-panel';
import { useAuth } from '@/components/auth-provider';
import { AdherenceBadge } from '@/components/badges';
import { CapabilityPanel } from '@/components/capability-panel';
import { ClinicianBriefPanel } from '@/components/clinician-brief-panel';
import { DateRangeFilter } from '@/components/date-range-filter';
import { DosageRequestHistory } from '@/components/dosage-requests';
import { ErrorBlock, LoadingBlock, Section } from '@/components/feedback';
import { NudgeComposer } from '@/components/nudge-composer';
import { PainChart } from '@/components/pain-chart';
import { PlanCard } from '@/components/plan-card';
import { RomChart } from '@/components/rom-chart';
import { SessionsTable } from '@/components/sessions-table';
import { ApiError, api } from '@/lib/client';
import { buildSessionsCsv, downloadCsv } from '@/lib/csv';
import { filterByRange, rangeStartIso, type DateRangePreset } from '@/lib/date-range';
import { adherenceWindow, exerciseName, formatDate } from '@/lib/format';
import type {
  AdherenceOut,
  AlertOut,
  ExerciseTemplateOut,
  PainPoint,
  PatientOut,
  PlanOut,
  RomPoint,
  SessionOut,
} from '@/lib/types';

interface DetailData {
  patient: PatientOut;
  plan: PlanOut | null;
  sessions: SessionOut[];
  alerts: AlertOut[];
  painPoints: PainPoint[];
  templates: ExerciseTemplateOut[];
  adherence: AdherenceOut | null;
}

export default function PatientDetailPage() {
  const params = useParams<{ id: string }>();
  const patientId = params.id;
  const { accessToken } = useAuth();

  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [range, setRange] = useState<DateRangePreset>('30d');
  /** ROM series keyed by the plan item it was fetched for. */
  const [romData, setRomData] = useState<{ itemId: string; points: RomPoint[] } | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    const token = accessToken;
    let cancelled = false;

    async function load() {
      try {
        const { from, to } = adherenceWindow();
        const [patient, plan, sessions, alerts, painPoints, templates] = await Promise.all([
          api.getPatient(token, patientId),
          api.getActivePlan(token, patientId),
          api.listSessions(token, { patientId }),
          api.listAlerts(token, { patientId }),
          api.painTrend(token, patientId),
          api.listExerciseTemplates(token),
        ]);
        let adherence: AdherenceOut | null = null;
        try {
          adherence = await api.adherence(token, patientId, from, to);
        } catch {
          adherence = null;
        }
        if (cancelled) return;
        setData({ patient, plan, sessions, alerts, painPoints, templates, adherence });
        setSelectedItemId((prev) =>
          prev && plan?.items.some((i) => i.id === prev) ? prev : (plan?.items[0]?.id ?? null),
        );
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load patient');
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken, patientId]);

  // ROM trend for the selected plan item. Result is keyed by item id so a
  // stale series never renders for a different selection.
  useEffect(() => {
    if (!accessToken || !selectedItemId) return;
    const itemId = selectedItemId;
    let cancelled = false;
    api
      .romTrend(accessToken, itemId)
      .then((points) => {
        if (!cancelled) setRomData({ itemId, points });
      })
      .catch(() => {
        if (!cancelled) setRomData({ itemId, points: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, selectedItemId]);

  const templateMap = useMemo(() => new Map((data?.templates ?? []).map((t) => [t.id, t])), [data]);

  const itemNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of data?.plan?.items ?? []) {
      map.set(item.id, exerciseName(templateMap.get(item.exercise_template_id)));
    }
    return map;
  }, [data, templateMap]);

  /** plan_item_id → exercise key (template `key`, e.g. 'heel_slide') — the
   * same identifier telemetry rows carry in `exercise_id`. */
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

  function handleAcknowledged(updated: AlertOut) {
    setData((prev) =>
      prev
        ? {
            ...prev,
            alerts: prev.alerts.map((a) => (a.id === updated.id ? updated : a)),
          }
        : prev,
    );
  }

  // Date-range preset. Analytics endpoints (rom-trend, pain-trend) don't
  // accept range params, so everything below is filtered client-side —
  // fine at seed scale.
  const rangeStart = useMemo(() => rangeStartIso(range), [range]);
  const filteredSessions = useMemo(
    () => filterByRange(data?.sessions ?? [], rangeStart, (s) => s.started_at),
    [data, rangeStart],
  );
  const filteredPainPoints = useMemo(
    () => filterByRange(data?.painPoints ?? [], rangeStart, (p) => p.recorded_at),
    [data, rangeStart],
  );
  const filteredRomPoints = useMemo(
    () => (romData ? filterByRange(romData.points, rangeStart, (p) => p.recorded_at) : null),
    [romData, rangeStart],
  );

  function handleExportCsv() {
    if (!data) return;
    const csv = buildSessionsCsv({
      sessions: filteredSessions,
      painPoints: filteredPainPoints,
      alerts: data.alerts,
      exerciseNameForItem: (id) => (id ? (itemNameById.get(id) ?? 'Exercise') : '—'),
    });
    const safeEmail = data.patient.email.replace(/[^a-z0-9]+/gi, '_');
    downloadCsv(`physiomirror-sessions-${safeEmail}.csv`, csv);
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <Link href="/patients" className="text-sm text-teal-700 hover:underline">
          ← Back to patients
        </Link>
        <ErrorBlock message={error} />
      </div>
    );
  }
  if (!data) return <LoadingBlock label="Loading patient…" />;

  const { patient, plan, alerts, adherence } = data;
  const unacknowledged = alerts.filter((a) => a.acknowledged_at === null).length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/patients" className="text-xs text-teal-700 hover:underline">
            ← Back to patients
          </Link>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-slate-900">
            {patient.email}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href={`/patients/${patientId}/report`}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100"
          >
            Print report
          </Link>
          <NudgeComposer patientId={patientId} />
          <AdherenceBadge pct={adherence ? adherence.adherence_pct : null} />
          {unacknowledged > 0 ? (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
              {unacknowledged} unacknowledged alert{unacknowledged === 1 ? '' : 's'}
            </span>
          ) : null}
        </div>
      </div>

      {/* date range — filters charts + session list client-side ----------- */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <DateRangeFilter value={range} onChange={setRange} />
        <p className="text-xs text-slate-400">applies to charts and sessions</p>
      </div>

      {/* profile ------------------------------------------------------- */}
      <Section title="Profile">
        <dl className="grid grid-cols-1 gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="w-32 shrink-0 text-slate-500">Email</dt>
            <dd className="text-slate-800">{patient.email}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 shrink-0 text-slate-500">Phone</dt>
            <dd className="text-slate-800">{patient.phone ?? '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 shrink-0 text-slate-500">Surgery</dt>
            <dd className="text-slate-800">{patient.profile?.surgery_type ?? '—'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-32 shrink-0 text-slate-500">Surgery date</dt>
            <dd className="text-slate-800">{formatDate(patient.profile?.surgery_date)}</dd>
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <dt className="w-32 shrink-0 text-slate-500">Notes</dt>
            <dd className="text-slate-800">{patient.profile?.notes ?? '—'}</dd>
          </div>
        </dl>
      </Section>

      {/* plan ------------------------------------------------------------ */}
      <Section
        title="Active plan"
        action={
          <Link
            href={`/patients/${patientId}/plan/edit`}
            className="rounded-md border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50"
          >
            {plan ? 'Edit plan' : 'Create plan'}
          </Link>
        }
      >
        {plan ? (
          <PlanCard plan={plan} templates={templateMap} />
        ) : (
          <p className="text-sm text-slate-500">
            No active plan — create one to prescribe exercises.
          </p>
        )}
      </Section>

      {/* dosage requests — caregiver/patient change requests for this
          patient's plan items (Phase 7); read-only history here, the
          actionable queue lives on the digest page. -------------------- */}
      <Section title="Dosage requests">
        <DosageRequestHistory
          patientId={patientId}
          itemLabel={(id) => itemNameById.get(id) ?? null}
          currentItem={(id) => plan?.items.find((i) => i.id === id) ?? null}
        />
      </Section>

      {/* AI clinician brief ------------------------------------------------- */}
      <Section title="AI clinician brief">
        <ClinicianBriefPanel patientId={patientId} />
      </Section>

      {/* Capability — how well sessions were performed (distinct from the
          adherence badge above, which only tracks sessions done). ------- */}
      <Section title="Form quality (capability)">
        <CapabilityPanel
          patientId={patientId}
          sessions={filteredSessions}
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
      </Section>

      {/* ROM trend -------------------------------------------------------- */}
      <Section
        title="ROM trend"
        action={
          plan && plan.items.length > 1 ? (
            <select
              aria-label="Plan item for ROM trend"
              className="rounded-md border border-slate-300 px-2 py-1.5 text-xs"
              value={selectedItemId ?? ''}
              onChange={(e) => setSelectedItemId(e.target.value)}
            >
              {plan.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {itemNameById.get(item.id) ?? 'Exercise'}
                </option>
              ))}
            </select>
          ) : undefined
        }
      >
        {plan && plan.items.length > 0 ? (
          romData !== null && romData.itemId === selectedItemId && filteredRomPoints !== null ? (
            <RomChart points={filteredRomPoints} />
          ) : (
            <LoadingBlock label="Loading ROM trend…" />
          )
        ) : (
          <p className="text-sm text-slate-500">No plan items to chart.</p>
        )}
      </Section>

      {/* pain trend --------------------------------------------------------- */}
      <Section title="Pain trend">
        <PainChart points={filteredPainPoints} />
      </Section>

      {/* sessions ------------------------------------------------------------ */}
      <Section
        title="Sessions"
        action={
          filteredSessions.length > 0 ? (
            <button
              type="button"
              onClick={handleExportCsv}
              className="rounded-md border border-teal-600 px-3 py-1.5 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-50"
            >
              Export CSV
            </button>
          ) : undefined
        }
      >
        <SessionsTable
          sessions={filteredSessions}
          painPoints={filteredPainPoints}
          exerciseNameForItem={(id) => (id ? (itemNameById.get(id) ?? 'Exercise') : '—')}
        />
      </Section>

      {/* alerts --------------------------------------------------------------- */}
      <Section title="Alerts">
        <AlertsPanel alerts={alerts} onAcknowledged={handleAcknowledged} />
      </Section>
    </div>
  );
}
