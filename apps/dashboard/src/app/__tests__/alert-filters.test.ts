import { describe, expect, it } from 'vitest';

import { alertTypeLabel, filterAlerts, toggleSetValue } from '@/lib/alert-filters';
import type { AlertOut, AlertSeverity, AlertType } from '@/lib/types';

function alert(overrides: Partial<AlertOut>): AlertOut {
  return {
    id: 'a-x',
    patient_id: 'p-1',
    type: 'inactivity',
    severity: 'info',
    payload: {},
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: '2025-03-01T00:00:00Z',
    ...overrides,
  };
}

const ALERTS: AlertOut[] = [
  alert({ id: 'a-1', type: 'high_pain', severity: 'critical' }),
  alert({ id: 'a-2', type: 'pain_increase', severity: 'warning' }),
  alert({ id: 'a-3', type: 'safety_violations', severity: 'warning' }),
  alert({ id: 'a-4', type: 'inactivity', severity: 'info' }),
];

describe('filterAlerts', () => {
  it('returns everything when both sets are empty', () => {
    expect(filterAlerts(ALERTS, new Set(), new Set())).toHaveLength(4);
  });

  it('filters by a single type', () => {
    const out = filterAlerts(ALERTS, new Set<AlertType>(['high_pain']), new Set());
    expect(out.map((a) => a.id)).toEqual(['a-1']);
  });

  it('filters by multiple severities', () => {
    const out = filterAlerts(ALERTS, new Set(), new Set<AlertSeverity>(['warning', 'info']));
    expect(out.map((a) => a.id)).toEqual(['a-2', 'a-3', 'a-4']);
  });

  it('ANDs type and severity constraints', () => {
    const out = filterAlerts(
      ALERTS,
      new Set<AlertType>(['high_pain', 'pain_increase']),
      new Set<AlertSeverity>(['warning']),
    );
    expect(out.map((a) => a.id)).toEqual(['a-2']);
  });

  it('returns [] when nothing matches', () => {
    const out = filterAlerts(ALERTS, new Set<AlertType>(['inactivity']), new Set(['critical']));
    expect(out).toEqual([]);
  });
});

describe('toggleSetValue', () => {
  it('adds missing values and removes present ones immutably', () => {
    const initial = new Set<AlertType>(['high_pain']);
    const added = toggleSetValue(initial, 'inactivity');
    expect(added.has('inactivity')).toBe(true);
    expect(initial.has('inactivity')).toBe(false); // original untouched

    const removed = toggleSetValue(added, 'high_pain');
    expect(removed.has('high_pain')).toBe(false);
    expect(removed.has('inactivity')).toBe(true);
  });
});

describe('alertTypeLabel', () => {
  it('humanises known types', () => {
    expect(alertTypeLabel('safety_violations')).toBe('Safety violations');
    expect(alertTypeLabel('high_pain')).toBe('High pain');
  });
});
