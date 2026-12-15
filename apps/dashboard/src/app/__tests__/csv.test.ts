import { describe, expect, it } from 'vitest';

import { buildSessionsCsv, csvField } from '@/lib/csv';
import type { AlertOut, PainPoint, SessionOut } from '@/lib/types';

const SESSION: SessionOut = {
  id: 's-1',
  patient_id: 'p-1',
  plan_item_id: 'item-1',
  started_at: '2025-03-01T09:00:00Z',
  ended_at: '2025-03-01T09:12:00Z',
  completed: true,
  summary: { completedReps: 8, targetReps: 10, peakAngleDeg: 158.4 },
  app_version: '0.1.0',
  model_variant: 'blazepose_lite',
  created_at: '2025-03-01T09:12:00Z',
  rep_results: [],
};

const PAIN: PainPoint[] = [
  { recorded_at: '2025-03-01T08:55:00Z', session_id: 's-1', timing: 'before', score: 3 },
  { recorded_at: '2025-03-01T09:12:00Z', session_id: 's-1', timing: 'after', score: 4 },
  { recorded_at: '2025-03-01T09:00:00Z', session_id: 'other', timing: 'before', score: 9 },
];

const ALERTS: AlertOut[] = [
  {
    id: 'a-1',
    patient_id: 'p-1',
    type: 'pain_increase',
    severity: 'warning',
    payload: { session_id: 's-1', before_score: 3, after_score: 6, delta: 3 },
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: '2025-03-01T09:13:00Z',
  },
  {
    id: 'a-2',
    patient_id: 'p-1',
    type: 'inactivity',
    severity: 'info',
    payload: { days_inactive: 2 },
    acknowledged_by: null,
    acknowledged_at: null,
    created_at: '2025-03-02T09:13:00Z',
  },
];

describe('csvField', () => {
  it('escapes commas, quotes and newlines', () => {
    expect(csvField('plain')).toBe('plain');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('line\nbreak')).toBe('"line\nbreak"');
    expect(csvField(42)).toBe('42');
    expect(csvField(null)).toBe('');
    expect(csvField('')).toBe('');
  });
});

describe('buildSessionsCsv', () => {
  const nameFor = () => 'Seated Knee Extension';

  it('emits a header plus one row per session', () => {
    const csv = buildSessionsCsv({
      sessions: [SESSION],
      painPoints: PAIN,
      alerts: ALERTS,
      exerciseNameForItem: nameFor,
    });
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'Date,Exercise,Reps achieved,Reps planned,Peak angle (deg),Pain before,Pain after,Duration (min),Alerts',
    );
    expect(lines).toHaveLength(2);
    // date, exercise, 8/10 reps, 158.4° peak, pain 3→4, 12 min, 1 alert
    // (the inactivity alert has no session_id and is not counted)
    expect(lines[1]).toBe('2025-03-01T09:00:00.000Z,Seated Knee Extension,8,10,158.4,3,4,12,1');
  });

  it('falls back to rep results for peak angle and leaves gaps blank', () => {
    const session: SessionOut = {
      ...SESSION,
      id: 's-2',
      summary: {},
      ended_at: null,
      rep_results: [
        { id: 'r-1', rep_index: 0, peak_angle: 120, valid: true, violations: [] },
        { id: 'r-2', rep_index: 1, peak_angle: 135, valid: true, violations: [] },
      ],
    };
    const csv = buildSessionsCsv({
      sessions: [session],
      painPoints: [],
      alerts: [],
      exerciseNameForItem: nameFor,
    });
    const row = csv.trimEnd().split('\r\n')[1];
    expect(row).toBe('2025-03-01T09:00:00.000Z,Seated Knee Extension,,,135,,,,0');
  });

  it('produces header-only output for no sessions', () => {
    const csv = buildSessionsCsv({
      sessions: [],
      painPoints: PAIN,
      alerts: ALERTS,
      exerciseNameForItem: nameFor,
    });
    expect(csv.trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('quotes exercise names containing commas', () => {
    const csv = buildSessionsCsv({
      sessions: [SESSION],
      painPoints: [],
      alerts: [],
      exerciseNameForItem: () => 'Squat, mini',
    });
    expect(csv.trimEnd().split('\r\n')[1]).toContain('"Squat, mini"');
  });
});
