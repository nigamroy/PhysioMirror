'use client';

/**
 * Clinician digest table (Sanchalan P7) — one row per linked patient with
 * 7-day activity, mean quality, pending dosage requests and open alerts.
 * Rows arrive pre-sorted (attention-needed first, see `sortDigestPatients`)
 * and clicking a row navigates to the patient detail page.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { formatRelativeTime } from '@/lib/format';
import { qualityTone } from '@/lib/telemetry';
import type { ClinicianDigestPatient } from '@/lib/types';

const QUALITY_TONES = {
  good: 'text-emerald-700',
  ok: 'text-amber-700',
  poor: 'text-red-700',
} as const;

export interface DigestRow {
  patient: ClinicianDigestPatient;
  /** Resolved display name (digest `name`, patient email, or id fallback). */
  name: string;
}

export function DigestTable({ rows }: { rows: DigestRow[] }) {
  const router = useRouter();
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4 font-medium">Patient</th>
            <th className="py-2 pr-4 font-medium">Sessions (7d)</th>
            <th className="py-2 pr-4 font-medium">Mean quality</th>
            <th className="py-2 pr-4 font-medium">Requests</th>
            <th className="py-2 pr-4 font-medium">Alerts</th>
            <th className="py-2 font-medium">Last session</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ patient, name }) => (
            <tr
              key={patient.patient_id}
              onClick={() => router.push(`/patients/${patient.patient_id}`)}
              className="cursor-pointer border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50"
            >
              <td className="py-2.5 pr-4 font-medium text-slate-800">
                <Link
                  href={`/patients/${patient.patient_id}`}
                  onClick={(e) => e.stopPropagation()}
                  className="text-teal-700 hover:underline"
                >
                  {name}
                </Link>
              </td>
              <td className="py-2.5 pr-4 tabular-nums text-slate-700">
                {patient.sessions_last_7d}
              </td>
              <td className="py-2.5 pr-4 tabular-nums">
                {patient.mean_quality_last_7d !== null ? (
                  <span className={QUALITY_TONES[qualityTone(patient.mean_quality_last_7d)]}>
                    {Math.round(patient.mean_quality_last_7d)}
                  </span>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </td>
              <td className="py-2.5 pr-4">
                {patient.pending_dosage_requests > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-medium text-sky-800">
                    {patient.pending_dosage_requests} request
                    {patient.pending_dosage_requests === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">none</span>
                )}
              </td>
              <td className="py-2.5 pr-4">
                {patient.open_alerts > 0 ? (
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                    {patient.open_alerts} alert{patient.open_alerts === 1 ? '' : 's'}
                  </span>
                ) : (
                  <span className="text-xs text-slate-400">none</span>
                )}
              </td>
              <td className="py-2.5 text-xs text-slate-500">
                {formatRelativeTime(patient.last_session_at)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
