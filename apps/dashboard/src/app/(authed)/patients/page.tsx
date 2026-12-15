'use client';

/**
 * Patient list: every patient linked to the signed-in clinician, with a
 * 14-day adherence badge and an unacknowledged-alert badge.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { AdherenceBadge, AlertCountBadge, worstSeverity } from '@/components/badges';
import { EmptyState, ErrorBlock } from '@/components/feedback';
import { ApiError, api } from '@/lib/client';
import { adherenceWindow, formatDate } from '@/lib/format';
import type { AdherenceOut, AlertOut, AlertSeverity, PatientOut } from '@/lib/types';

interface Row {
  patient: PatientOut;
  adherence: AdherenceOut | null;
  alertCount: number;
  worstSeverity: AlertSeverity | null;
}

export default function PatientsPage() {
  const { accessToken } = useAuth();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;

    async function load() {
      try {
        const token = accessToken as string;
        const [patients, alerts] = await Promise.all([
          api.listPatients(token),
          api.listAlerts(token, { unacknowledgedOnly: true }),
        ]);

        const alertsByPatient = new Map<string, AlertOut[]>();
        for (const alert of alerts) {
          const list = alertsByPatient.get(alert.patient_id) ?? [];
          list.push(alert);
          alertsByPatient.set(alert.patient_id, list);
        }

        const { from, to } = adherenceWindow();
        const rows = await Promise.all(
          patients.map(async (patient) => {
            let adherence: AdherenceOut | null = null;
            try {
              adherence = await api.adherence(token, patient.id, from, to);
            } catch {
              adherence = null; // show "—" rather than failing the whole list
            }
            const patientAlerts = alertsByPatient.get(patient.id) ?? [];
            return {
              patient,
              adherence,
              alertCount: patientAlerts.length,
              worstSeverity: worstSeverity(patientAlerts.map((a) => a.severity)),
            };
          }),
        );
        if (!cancelled) setRows(rows);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load patients');
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  return (
    <div className="animate-fade-in flex flex-col gap-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Patients</h1>
        <p className="text-xs text-slate-500">Adherence over the last 14 days</p>
      </div>

      {error ? <ErrorBlock message={error} /> : null}
      {rows === null && !error ? (
        <div
          role="status"
          aria-label="Loading patients…"
          className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
        >
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div
              key={i}
              aria-hidden
              className="flex h-full flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm"
            >
              <div className="skeleton h-4 w-2/3" />
              <div className="skeleton h-3 w-1/2" />
              <div className="mt-auto flex gap-2 pt-2">
                <div className="skeleton h-5 w-24 rounded-full" />
                <div className="skeleton h-5 w-16 rounded-full" />
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {rows !== null && rows.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
          <EmptyState
            title="No patients yet"
            hint="Patients will appear here once they are linked to your clinician account."
          />
        </div>
      ) : null}

      {rows !== null && rows.length > 0 ? (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ patient, adherence, alertCount, worstSeverity: worst }) => (
            <li key={patient.id}>
              <Link
                href={`/patients/${patient.id}`}
                className="flex h-full flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-teal-400 hover:shadow"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{patient.email}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {patient.profile?.surgery_type ?? 'No surgery on record'}
                      {patient.profile?.surgery_date
                        ? ` · ${formatDate(patient.profile.surgery_date)}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="mt-auto flex flex-wrap gap-2">
                  <AdherenceBadge pct={adherence ? adherence.adherence_pct : null} />
                  <AlertCountBadge count={alertCount} worst={worst} />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
