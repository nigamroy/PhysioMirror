'use client';

/**
 * Global alerts feed — recent alerts across every patient linked to the
 * signed-in clinician.
 *
 * `GET /api/v1/alerts` without `patient_id` already scopes to the caller's
 * linked patients (care_links), so a single call serves this page; patient
 * names are resolved client-side from the patients list. Rows link through
 * to the patient detail page.
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';

import { AlertsPanel } from '@/components/alerts-panel';
import { useAuth } from '@/components/auth-provider';
import { ErrorBlock, SkeletonRows } from '@/components/feedback';
import { ApiError, api } from '@/lib/client';
import type { AlertOut, PatientOut } from '@/lib/types';

export default function AlertsPage() {
  const { accessToken } = useAuth();
  const [patients, setPatients] = useState<PatientOut[] | null>(null);
  const [alerts, setAlerts] = useState<AlertOut[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    const token = accessToken;
    let cancelled = false;

    async function load() {
      try {
        const [patientList, alertList] = await Promise.all([
          api.listPatients(token),
          // No patientId → API returns alerts for all linked patients,
          // newest first.
          api.listAlerts(token),
        ]);
        if (cancelled) return;
        setPatients(patientList);
        setAlerts(alertList);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load alerts');
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  const emailByPatientId = useMemo(
    () => new Map((patients ?? []).map((p) => [p.id, p.email])),
    [patients],
  );

  function handleAcknowledged(updated: AlertOut) {
    setAlerts((prev) => (prev ? prev.map((a) => (a.id === updated.id ? updated : a)) : prev));
  }

  const loading = alerts === null && error === null;
  const unacknowledged = (alerts ?? []).filter((a) => a.acknowledged_at === null).length;

  return (
    <div className="animate-fade-in flex flex-col gap-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Alerts</h1>
        {alerts !== null && unacknowledged > 0 ? (
          <p className="text-xs text-slate-500">
            {unacknowledged} unacknowledged across your patients
          </p>
        ) : null}
      </div>

      {error ? <ErrorBlock message={error} /> : null}
      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <SkeletonRows label="Loading alerts…" rows={5} />
        </div>
      ) : null}
      {alerts !== null ? (
        <AlertsPanel
          alerts={alerts}
          onAcknowledged={handleAcknowledged}
          patientLink={(patientId) => (
            <Link
              href={`/patients/${patientId}`}
              className="font-medium text-teal-700 hover:underline"
            >
              {emailByPatientId.get(patientId) ?? 'Unknown patient'}
            </Link>
          )}
        />
      ) : null}
    </div>
  );
}
