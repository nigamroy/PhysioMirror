'use client';

/**
 * Clinician digest (Sanchalan P7) — the batched morning overview.
 *
 * One row per linked patient, sorted attention-needed first (open alerts →
 * pending dosage requests → low quality), plus the pending dosage-request
 * queue with one-tap approve/reject. Patient names come from the digest's
 * optional `name`, falling back to the patient-list email; exercise names
 * and current values come from each requester's active plan.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { DigestTable, type DigestRow } from '@/components/digest-table';
import { DosageRequestQueue } from '@/components/dosage-requests';
import { EmptyState, ErrorBlock, Section, SkeletonRows } from '@/components/feedback';
import { ApiError, api } from '@/lib/client';
import { sortDigestPatients } from '@/lib/digest';
import { exerciseName } from '@/lib/format';
import type {
  ClinicianDigestOut,
  DosageRequestOut,
  ExerciseTemplateOut,
  PatientOut,
  PlanItemOut,
  PlanOut,
} from '@/lib/types';

export default function DigestPage() {
  const { accessToken } = useAuth();
  const [digest, setDigest] = useState<ClinicianDigestOut | null>(null);
  const [requests, setRequests] = useState<DosageRequestOut[] | null>(null);
  const [patients, setPatients] = useState<PatientOut[] | null>(null);
  const [templates, setTemplates] = useState<ExerciseTemplateOut[] | null>(null);
  /** plan_item_id → item, across requesters' active plans. */
  const [itemsById, setItemsById] = useState<Map<string, PlanItemOut>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (token: string) => {
    const [digestOut, requestList, patientList, templateList] = await Promise.all([
      api.getClinicianDigest(token),
      api.listDosageRequests(token, { status: 'pending' }),
      api.listPatients(token),
      api.listExerciseTemplates(token),
    ]);
    // Active plans only for patients with pending requests — needed to name
    // the exercise and render "current → requested" field changes.
    const requesterIds = [...new Set(requestList.map((r) => r.patient_id))];
    const plans = await Promise.all(
      requesterIds.map((id) => api.getActivePlan(token, id).catch(() => null as PlanOut | null)),
    );
    const items = new Map<string, PlanItemOut>();
    for (const plan of plans) {
      for (const item of plan?.items ?? []) items.set(item.id, item);
    }
    return { digestOut, requestList, patientList, templateList, items };
  }, []);

  const refreshQueue = useCallback(async () => {
    if (!accessToken) return;
    const token = accessToken;
    try {
      const [digestOut, requestList] = await Promise.all([
        api.getClinicianDigest(token),
        api.listDosageRequests(token, { status: 'pending' }),
      ]);
      setDigest(digestOut);
      setRequests(requestList);
    } catch {
      // Keep the stale queue visible; the next action or reload retries.
    }
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    const token = accessToken;
    let cancelled = false;

    load(token)
      .then(({ digestOut, requestList, patientList, templateList, items }) => {
        if (cancelled) return;
        setDigest(digestOut);
        setRequests(requestList);
        setPatients(patientList);
        setTemplates(templateList);
        setItemsById(items);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load the digest');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, load]);

  const emailByPatientId = useMemo(
    () => new Map((patients ?? []).map((p) => [p.id, p.email])),
    [patients],
  );
  const templateById = useMemo(() => new Map((templates ?? []).map((t) => [t.id, t])), [templates]);

  function patientLabel(patientId: string): string {
    const digestName = digest?.patients.find((p) => p.patient_id === patientId)?.name;
    return digestName ?? emailByPatientId.get(patientId) ?? `Patient ${patientId.slice(0, 8)}`;
  }

  function itemLabel(planItemId: string): string | null {
    const item = itemsById.get(planItemId);
    if (!item) return null;
    return exerciseName(templateById.get(item.exercise_template_id));
  }

  function handleResolved(updated: DosageRequestOut) {
    setRequests((prev) => (prev ? prev.filter((r) => r.id !== updated.id) : prev));
    setDigest((prev) =>
      prev
        ? {
            patients: prev.patients.map((p) =>
              p.patient_id === updated.patient_id && p.pending_dosage_requests > 0
                ? { ...p, pending_dosage_requests: p.pending_dosage_requests - 1 }
                : p,
            ),
          }
        : prev,
    );
  }

  const rows: DigestRow[] | null =
    digest === null
      ? null
      : sortDigestPatients(digest.patients).map((patient) => ({
          patient,
          name: patient.name ?? emailByPatientId.get(patient.patient_id) ?? 'Unknown patient',
        }));

  const loading = digest === null && error === null;

  return (
    <div className="animate-fade-in flex flex-col gap-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Digest</h1>
        <p className="text-xs text-slate-500">
          Batched overview — patients needing attention first
        </p>
      </div>

      {error ? <ErrorBlock message={error} /> : null}

      <Section title="Patients">
        {loading ? (
          <SkeletonRows label="Loading digest…" rows={5} />
        ) : rows !== null && rows.length === 0 ? (
          <EmptyState
            title="No patients yet"
            hint="Patients will appear here once they are linked to your clinician account."
          />
        ) : rows !== null ? (
          <DigestTable rows={rows} />
        ) : null}
      </Section>

      <Section title="Pending dosage requests">
        {requests === null && !error ? (
          <SkeletonRows label="Loading dosage requests…" rows={3} />
        ) : requests !== null ? (
          <DosageRequestQueue
            requests={requests}
            patientLabel={patientLabel}
            itemLabel={itemLabel}
            currentItem={(id) => itemsById.get(id) ?? null}
            onResolved={handleResolved}
            onRefreshNeeded={() => void refreshQueue()}
          />
        ) : null}
      </Section>
    </div>
  );
}
