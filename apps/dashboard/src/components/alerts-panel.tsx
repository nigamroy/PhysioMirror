'use client';

/**
 * Alerts list with type/severity filter chips, expandable payload details
 * and a per-alert acknowledge action. Acknowledge calls the API directly and
 * reports back via `onAcknowledged` so the parent can refresh its copy of
 * the list.
 *
 * `patientLink` optionally renders a per-row patient reference (name/link) —
 * used by the global /alerts page to point at each patient's detail page.
 */
import { useMemo, useState, type ReactNode } from 'react';

import { useAuth } from '@/components/auth-provider';
import { SeverityBadge } from '@/components/badges';
import { EmptyState } from '@/components/feedback';
import { ApiError, api } from '@/lib/client';
import {
  ALERT_SEVERITIES,
  ALERT_TYPES,
  alertTypeLabel,
  filterAlerts,
  toggleSetValue,
} from '@/lib/alert-filters';
import { formatDateTime } from '@/lib/format';
import type { AlertOut, AlertSeverity, AlertType } from '@/lib/types';

/** Soft per-severity tones for the summary strip (matches SeverityBadge hues). */
const STRIP_TONES: Record<AlertSeverity, string> = {
  critical: 'border-red-200 bg-red-50 text-red-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
};

function Chip({
  label,
  selected,
  onToggle,
}: {
  label: string;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={`rounded-full border px-2.5 py-1 text-xs font-medium transition ${
        selected
          ? 'border-teal-600 bg-teal-50 text-teal-800'
          : 'border-slate-300 text-slate-600 hover:bg-slate-100'
      }`}
    >
      {label}
    </button>
  );
}

export function AlertsPanel({
  alerts,
  onAcknowledged,
  patientLink,
}: {
  alerts: AlertOut[];
  onAcknowledged?: (updated: AlertOut) => void;
  /** Render a patient reference for a row (global feed); omit for one patient. */
  patientLink?: (patientId: string) => ReactNode;
}) {
  const { accessToken } = useAuth();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedTypes, setSelectedTypes] = useState<ReadonlySet<AlertType>>(new Set());
  const [selectedSeverities, setSelectedSeverities] = useState<ReadonlySet<AlertSeverity>>(
    new Set(),
  );
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(new Set());

  const visible = useMemo(
    () => filterAlerts(alerts, selectedTypes, selectedSeverities),
    [alerts, selectedTypes, selectedSeverities],
  );

  /** Severity counts within the currently filtered set (summary strip). */
  const severityCounts = useMemo(() => {
    const counts = new Map<AlertSeverity, number>();
    for (const alert of visible) {
      counts.set(alert.severity, (counts.get(alert.severity) ?? 0) + 1);
    }
    return counts;
  }, [visible]);

  async function acknowledge(alertId: string) {
    if (!accessToken) return;
    setPendingId(alertId);
    setError(null);
    try {
      const updated = await api.acknowledgeAlert(accessToken, alertId);
      onAcknowledged?.(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to acknowledge alert');
    } finally {
      setPendingId(null);
    }
  }

  if (alerts.length === 0) {
    return (
      <EmptyState
        tone="calm"
        title="All clear — no alerts"
        hint="New alerts (high pain, pain increases, safety violations, inactivity) will appear here."
      />
    );
  }

  const filtering = selectedTypes.size > 0 || selectedSeverities.size > 0;

  return (
    <div className="flex flex-col gap-3">
      {/* severity summary — counts within the current filter; clicking a
          count toggles the matching severity chip ---------------------- */}
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Severity summary">
        <span className="mr-1 text-xs font-medium uppercase tracking-wide text-slate-400">
          Summary
        </span>
        {ALERT_SEVERITIES.map((severity) => {
          const count = severityCounts.get(severity) ?? 0;
          return (
            <button
              key={severity}
              type="button"
              aria-pressed={selectedSeverities.has(severity)}
              title={`${count} ${severity} alert${count === 1 ? '' : 's'} in view — click to filter`}
              onClick={() => setSelectedSeverities((prev) => toggleSetValue(prev, severity))}
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:shadow-sm ${
                count > 0
                  ? STRIP_TONES[severity]
                  : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50'
              }`}
            >
              <span className="tabular-nums">{count}</span> {severity}
            </button>
          );
        })}
      </div>

      {/* filter chips ---------------------------------------------------- */}
      <div className="flex flex-col gap-2" aria-label="Alert filters">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium uppercase tracking-wide text-slate-400">
            Type
          </span>
          {ALERT_TYPES.map((type) => (
            <Chip
              key={type}
              label={alertTypeLabel(type)}
              selected={selectedTypes.has(type)}
              onToggle={() => setSelectedTypes((prev) => toggleSetValue(prev, type))}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs font-medium uppercase tracking-wide text-slate-400">
            Severity
          </span>
          {ALERT_SEVERITIES.map((severity) => (
            <Chip
              key={severity}
              label={severity}
              selected={selectedSeverities.has(severity)}
              onToggle={() => setSelectedSeverities((prev) => toggleSetValue(prev, severity))}
            />
          ))}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {error}
        </div>
      ) : null}

      {visible.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">
          No alerts match the selected filters.{' '}
          {filtering ? (
            <button
              type="button"
              className="text-teal-700 hover:underline"
              onClick={() => {
                setSelectedTypes(new Set());
                setSelectedSeverities(new Set());
              }}
            >
              Clear filters
            </button>
          ) : null}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {visible.map((alert) => {
            const acknowledged = alert.acknowledged_at !== null;
            const expanded = expandedIds.has(alert.id);
            const hasPayload = Object.keys(alert.payload).length > 0;
            return (
              <li
                key={alert.id}
                className="rounded-md border border-slate-200 px-4 py-3 transition-colors hover:border-slate-300 hover:bg-slate-50/50"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-slate-900">
                        {alertTypeLabel(alert.type)}
                      </span>
                      <SeverityBadge severity={alert.severity} />
                      {acknowledged ? (
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
                          acknowledged
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-slate-500">
                      {formatDateTime(alert.created_at)}
                      {patientLink ? (
                        <>
                          {' · '}
                          {patientLink(alert.patient_id)}
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!acknowledged ? (
                      <button
                        type="button"
                        disabled={pendingId === alert.id}
                        onClick={() => void acknowledge(alert.id)}
                        className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
                      >
                        {pendingId === alert.id ? 'Acknowledging…' : 'Acknowledge'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={expanded}
                      aria-label={expanded ? 'Hide details' : 'Show details'}
                      onClick={() => setExpandedIds((prev) => toggleSetValue(prev, alert.id))}
                      className="rounded-md border border-slate-300 px-2 py-1.5 text-xs font-medium text-slate-500 transition-colors hover:bg-slate-100"
                    >
                      {expanded ? '▾' : '▸'}
                    </button>
                  </div>
                </div>

                {expanded ? (
                  <div className="expandable" data-expanded="true">
                    <div className="expandable-inner mt-3 border-t border-slate-100 pt-3">
                      {hasPayload ? (
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-slate-600">
                          {Object.entries(alert.payload).map(([key, value]) => (
                            <div key={key} className="contents">
                              <dt className="font-medium text-slate-700">{key}</dt>
                              <dd className="break-all">
                                {typeof value === 'object' && value !== null
                                  ? JSON.stringify(value, null, 2)
                                  : String(value)}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="text-xs text-slate-400">No additional details.</p>
                      )}
                      <p className="mt-2 text-[11px] text-slate-400">alert id: {alert.id}</p>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
