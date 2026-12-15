'use client';

/**
 * Dosage-change requests (Sanchalan P7 — caregiver request flow).
 *
 * `DosageRequestQueue` is the clinician's pending queue with one-tap
 * approve/reject: a single click puts the row into an inline pending
 * state; failures roll the buttons back with an inline error, and a 409
 * (already resolved elsewhere) asks the parent to refresh.
 *
 * `DosageRequestHistory` self-fetches one patient's newest-first request
 * list and renders it read-only with status badges — same pattern as
 * `PlanChangeHistory`.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { EmptyState } from '@/components/feedback';
import { ApiError, api } from '@/lib/client';
import { describeFieldChanges, requesterLabel } from '@/lib/digest';
import { formatRelativeTime } from '@/lib/format';
import type {
  DosageRequestOut,
  DosageRequestStatus,
  DosageResolveAction,
  PlanItemOut,
} from '@/lib/types';

const STATUS_BADGE: Record<DosageRequestStatus, string> = {
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-emerald-100 text-emerald-800',
  rejected: 'bg-slate-100 text-slate-600',
};

function StatusBadge({ status }: { status: DosageRequestStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_BADGE[status]}`}
    >
      {status}
    </span>
  );
}

/* ------------------------------------------------------------------ queue */

export function DosageRequestQueue({
  requests,
  patientLabel,
  itemLabel,
  currentItem,
  onResolved,
  onRefreshNeeded,
}: {
  requests: DosageRequestOut[];
  /** patient_id → display name. */
  patientLabel: (patientId: string) => string;
  /** plan_item_id → exercise name (null when the item can't be resolved). */
  itemLabel: (planItemId: string) => string | null;
  /** plan_item_id → current plan item, for "2 → 3" change rendering. */
  currentItem?: (planItemId: string) => PlanItemOut | null;
  /** Called with the updated row after a successful resolve. */
  onResolved?: (updated: DosageRequestOut) => void;
  /** Called when a resolve comes back 409 — parent should refetch. */
  onRefreshNeeded?: () => void;
}) {
  const { accessToken } = useAuth();
  const [pendingAction, setPendingAction] = useState<Record<string, DosageResolveAction>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);

  async function resolve(request: DosageRequestOut, action: DosageResolveAction) {
    if (!accessToken || pendingAction[request.id]) return;
    setPendingAction((prev) => ({ ...prev, [request.id]: action }));
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[request.id];
      return next;
    });
    try {
      const updated = await api.resolveDosageRequest(accessToken, request.id, action);
      setNotice(
        `Request ${action === 'approve' ? 'approved' : 'rejected'} for ${patientLabel(request.patient_id)}.`,
      );
      onResolved?.(updated);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Already resolved by someone else (or an earlier click) — the row
        // is stale; let the parent refetch so the queue shows the truth.
        setNotice('That request was already resolved — refreshing the queue.');
        onRefreshNeeded?.();
      } else {
        // Rollback: the buttons return and the row keeps its place.
        setRowErrors((prev) => ({
          ...prev,
          [request.id]: err instanceof ApiError ? err.message : 'Failed to resolve the request',
        }));
      }
    } finally {
      setPendingAction((prev) => {
        const next = { ...prev };
        delete next[request.id];
        return next;
      });
    }
  }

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

      {requests.length === 0 ? (
        <EmptyState
          tone="calm"
          title="No pending dosage requests"
          hint="Requests from patients and caregivers will appear here for review."
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {requests.map((request) => {
            const action = pendingAction[request.id];
            const rowError = rowErrors[request.id];
            return (
              <li
                key={request.id}
                data-testid={`dosage-request-${request.id}`}
                className="rounded-md border border-slate-200 px-4 py-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/patients/${request.patient_id}`}
                        className="text-sm font-medium text-teal-700 hover:underline"
                      >
                        {patientLabel(request.patient_id)}
                      </Link>
                      <span className="text-sm text-slate-700">
                        {itemLabel(request.plan_item_id) ?? 'Plan item'}
                      </span>
                      <StatusBadge status={request.status} />
                    </div>
                    <p className="text-sm text-slate-800">
                      {describeFieldChanges(
                        request.field_changes,
                        currentItem?.(request.plan_item_id),
                      )}
                    </p>
                    {request.note ? (
                      <p className="text-xs text-slate-600">“{request.note}”</p>
                    ) : null}
                    <p className="text-xs text-slate-500">
                      requested by {requesterLabel(request)} ·{' '}
                      {formatRelativeTime(request.created_at)}
                    </p>
                    {rowError ? (
                      <p role="alert" className="text-xs text-red-700">
                        {rowError}
                      </p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={action !== undefined}
                      onClick={() => void resolve(request, 'approve')}
                      className="rounded-md bg-teal-700 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-teal-600 disabled:opacity-50"
                    >
                      {action === 'approve' ? 'Approving…' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      disabled={action !== undefined}
                      onClick={() => void resolve(request, 'reject')}
                      className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
                    >
                      {action === 'reject' ? 'Rejecting…' : 'Reject'}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- history */

export function DosageRequestHistory({
  patientId,
  itemLabel,
  currentItem,
}: {
  patientId: string;
  itemLabel?: (planItemId: string) => string | null;
  currentItem?: (planItemId: string) => PlanItemOut | null;
}) {
  const { accessToken } = useAuth();
  const [requests, setRequests] = useState<DosageRequestOut[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    api
      .listPatientDosageRequests(accessToken, patientId)
      .then((rows) => {
        if (!cancelled) setRequests(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load dosage requests');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, patientId]);

  if (error) {
    return <p className="text-sm text-red-700">{error}</p>;
  }
  if (requests === null) {
    return <p className="text-sm text-slate-500">Loading dosage requests…</p>;
  }
  if (requests.length === 0) {
    return <p className="text-sm text-slate-500">No dosage requests for this patient yet.</p>;
  }
  return (
    <ul className="flex flex-col" data-testid="dosage-request-history">
      {requests.map((request) => (
        <li
          key={request.id}
          className="flex flex-col gap-1 border-b border-slate-100 py-2.5 last:border-0"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <StatusBadge status={request.status} />
            <span className="font-medium text-slate-800">
              {itemLabel?.(request.plan_item_id) ?? 'Plan item'}
            </span>
            <span className="text-xs text-slate-400">{formatRelativeTime(request.created_at)}</span>
          </div>
          <p className="text-xs text-slate-600">
            {describeFieldChanges(request.field_changes, currentItem?.(request.plan_item_id))}
          </p>
          {request.note ? <p className="text-xs text-slate-500">“{request.note}”</p> : null}
          <p className="text-[11px] text-slate-400">
            requested by {requesterLabel(request)}
            {request.resolved_at !== null
              ? ` · resolved ${formatRelativeTime(request.resolved_at)}`
              : ''}
          </p>
        </li>
      ))}
    </ul>
  );
}
