'use client';

/**
 * Plan change history (Sanchalan P5/P6) — append-only `plan_change` audit
 * rows: who (actor role), what (change_type + readable payload), when.
 * Payload renders as a key:value list, never a raw JSON blob.
 */
import { useEffect, useState } from 'react';

import { useAuth } from '@/components/auth-provider';
import { ApiError, api } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { PlanChangeOut } from '@/lib/types';

const ROLE_BADGE: Record<string, string> = {
  clinician: 'bg-teal-100 text-teal-800',
  admin: 'bg-slate-200 text-slate-700',
  patient: 'bg-sky-100 text-sky-800',
  caregiver: 'bg-amber-100 text-amber-800',
};

const CHANGE_LABELS: Record<string, string> = {
  create: 'Plan created',
  update: 'Plan updated',
};

function changeLabel(changeType: string): string {
  const known = CHANGE_LABELS[changeType];
  if (known) return known;
  const pretty = changeType.split(/[_-]+/).filter(Boolean).join(' ');
  return pretty ? pretty.charAt(0).toUpperCase() + pretty.slice(1) : changeType;
}

/** One payload entry as readable text — scalars inline, containers
 * summarized so the log never shows a raw JSON blob. */
function payloadEntryLabel(key: string, value: unknown): string {
  const prettyKey = key.split(/[_-]+/).filter(Boolean).join(' ');
  if (value === null || value === undefined) return `${prettyKey}: —`;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return `${prettyKey}: ${String(value)}`;
  }
  if (Array.isArray(value)) {
    return `${prettyKey}: ${value.length} item${value.length === 1 ? '' : 's'}`;
  }
  if (typeof value === 'object') {
    return `${prettyKey}: ${Object.keys(value as Record<string, unknown>).length} fields`;
  }
  return `${prettyKey}: ${String(value)}`;
}

function ChangeRow({ change }: { change: PlanChangeOut }) {
  const entries = Object.entries(change.payload ?? {});
  const roleTone = ROLE_BADGE[change.actor_role] ?? 'bg-slate-100 text-slate-600';
  return (
    <li className="flex flex-col gap-1 border-b border-slate-100 py-2.5 last:border-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span
          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${roleTone}`}
        >
          {change.actor_role}
        </span>
        <span className="font-medium text-slate-800">{changeLabel(change.change_type)}</span>
        <span className="text-xs text-slate-400">{formatDateTime(change.created_at)}</span>
      </div>
      {entries.length > 0 ? (
        <ul className="ml-1 flex flex-col gap-0.5">
          {entries.map(([key, value]) => (
            <li key={key} className="text-xs text-slate-500">
              {payloadEntryLabel(key, value)}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function PlanChangeHistory({ planId }: { planId: string }) {
  const { accessToken } = useAuth();
  const [changes, setChanges] = useState<PlanChangeOut[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) return;
    let cancelled = false;
    api
      .getPlanChanges(accessToken, planId)
      .then((rows) => {
        if (!cancelled) setChanges(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Failed to load change history');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [accessToken, planId]);

  if (error) {
    return <p className="text-sm text-red-700">{error}</p>;
  }
  if (changes === null) {
    return <p className="text-sm text-slate-500">Loading change history…</p>;
  }
  if (changes.length === 0) {
    return <p className="text-sm text-slate-500">No changes recorded for this plan yet.</p>;
  }
  return (
    <ul className="flex flex-col" data-testid="plan-change-history">
      {changes.map((change) => (
        <ChangeRow key={change.id} change={change} />
      ))}
    </ul>
  );
}
