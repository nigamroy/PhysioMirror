/**
 * Alert type/severity filtering shared by the patient-detail alerts panel
 * and the global /alerts page. Filters are multi-select chip sets; an empty
 * set means "no constraint" (show everything).
 */
import type { AlertOut, AlertSeverity, AlertType } from './types';

export const ALERT_TYPE_LABELS: Record<AlertType, string> = {
  pain_increase: 'Pain increase',
  high_pain: 'High pain',
  safety_violations: 'Safety violations',
  inactivity: 'Inactivity',
};

export const ALERT_TYPES: readonly AlertType[] = [
  'high_pain',
  'pain_increase',
  'safety_violations',
  'inactivity',
];

export const ALERT_SEVERITIES: readonly AlertSeverity[] = ['critical', 'warning', 'info'];

export function alertTypeLabel(type: AlertType): string {
  return ALERT_TYPE_LABELS[type] ?? type;
}

/**
 * Keep alerts whose type is in `types` (or `types` is empty) AND whose
 * severity is in `severities` (or `severities` is empty).
 */
export function filterAlerts(
  alerts: AlertOut[],
  types: ReadonlySet<AlertType>,
  severities: ReadonlySet<AlertSeverity>,
): AlertOut[] {
  return alerts.filter(
    (alert) =>
      (types.size === 0 || types.has(alert.type)) &&
      (severities.size === 0 || severities.has(alert.severity)),
  );
}

/** Immutable toggle helper for chip state (`Set` in React state). */
export function toggleSetValue<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) {
    next.delete(value);
  } else {
    next.add(value);
  }
  return next;
}
