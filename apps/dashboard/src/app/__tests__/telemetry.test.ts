import { describe, expect, it } from 'vitest';

import {
  computeVerdict,
  faultLabel,
  groupFaults,
  isTrackingKey,
  qualityTone,
  trackingQuality,
} from '@/lib/telemetry';
import type { SessionFaultOut, SessionOut, SessionTelemetryOut } from '@/lib/types';

function fault(partial: Partial<SessionFaultOut>): SessionFaultOut {
  return {
    id: 'f-1',
    exercise_id: 'wall_squat',
    fault_key: 'wsq_knees_forward',
    severity: 'warning',
    joint_or_landmark: null,
    rep_index: null,
    occurred_at_ms: 0,
    created_at: '2025-03-01T09:00:00Z',
    ...partial,
  };
}

function session(partial: Partial<SessionOut> = {}): SessionOut {
  return {
    id: 's-1',
    patient_id: 'p-1',
    plan_item_id: 'item-1',
    started_at: '2025-03-01T09:00:00Z',
    ended_at: '2025-03-01T09:10:00Z',
    completed: true,
    summary: {},
    app_version: null,
    model_variant: null,
    created_at: '2025-03-01T09:10:00Z',
    rep_results: [],
    ...partial,
  };
}

describe('faultLabel', () => {
  it('maps known constraint ids to clinician labels', () => {
    expect(faultLabel('wsq_knees_forward')).toBe('Knees past toes');
    expect(faultLabel('slr_knee_bend')).toBe('Knee bent during lift');
  });

  it('maps feedback.* cue keys', () => {
    expect(faultLabel('feedback.form.knees_past_toes')).toBe('Knees past toes');
    expect(faultLabel('feedback.form.tracking_lost')).toBe('Tracking lost');
  });

  it('prettifies unknown keys — never raw snake_case', () => {
    expect(faultLabel('wsq_new_constraint')).toBe('Wsq new constraint');
    expect(faultLabel('feedback.form.brand_new')).toBe('Brand new');
    expect(faultLabel('')).toBe('');
  });
});

describe('isTrackingKey', () => {
  it('detects tracking-loss keys', () => {
    expect(isTrackingKey('feedback.form.tracking_lost')).toBe(true);
    expect(isTrackingKey('wsq_knees_forward')).toBe(false);
  });
});

describe('groupFaults', () => {
  it('groups by fault_key with counts, worst severity and rep indexes', () => {
    const groups = groupFaults([
      fault({ id: '1', fault_key: 'wsq_knees_forward', rep_index: 0 }),
      fault({ id: '2', fault_key: 'wsq_knees_forward', severity: 'info', rep_index: 2 }),
      fault({ id: '3', fault_key: 'wsq_rom', severity: 'info', rep_index: 1 }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      fault_key: 'wsq_knees_forward',
      label: 'Knees past toes',
      count: 2,
      severity: 'warning',
      repIndexes: [0, 2],
    });
    expect(groups[1]).toMatchObject({ fault_key: 'wsq_rom', count: 1 });
  });

  it('excludes tracking episodes (surfaced separately)', () => {
    const groups = groupFaults([
      fault({ fault_key: 'feedback.form.tracking_lost' }),
      fault({ fault_key: 'wsq_shift' }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].fault_key).toBe('wsq_shift');
  });

  it('orders by count then severity', () => {
    const groups = groupFaults([
      fault({ fault_key: 'a_one', severity: 'info' }),
      fault({ fault_key: 'b_two', severity: 'critical' }),
    ]);
    expect(groups[0].fault_key).toBe('b_two');
  });
});

describe('trackingQuality', () => {
  const s = session();

  it('reads summary keys when present', () => {
    const t = trackingQuality(
      session({ summary: { trackingLostCount: 3, trackingDropoutPct: 12.5 } }),
      null,
    );
    expect(t).toEqual({ episodes: 3, dropoutPct: 12.5 });
  });

  it('falls back to counting tracking faults', () => {
    const telemetry: SessionTelemetryOut = {
      faults: [
        fault({ fault_key: 'feedback.form.tracking_lost' }),
        fault({ fault_key: 'feedback.form.tracking_lost' }),
        fault({ fault_key: 'wsq_shift' }),
      ],
      rep_scores: [],
    };
    expect(trackingQuality(s, telemetry)).toEqual({ episodes: 2, dropoutPct: null });
  });

  it('returns nulls when nothing is recorded', () => {
    expect(trackingQuality(s, null)).toEqual({ episodes: null, dropoutPct: null });
  });
});

describe('computeVerdict', () => {
  it('builds a counted/fault/dominant line from telemetry', () => {
    const telemetry: SessionTelemetryOut = {
      rep_scores: [
        { rep_index: 0, counted: true, quality_score: 90, fault_codes: [] },
        { rep_index: 1, counted: true, quality_score: 80, fault_codes: [] },
        { rep_index: 2, counted: false, quality_score: 40, fault_codes: ['wsq_rom'] },
      ],
      faults: [
        fault({ fault_key: 'wsq_rom', severity: 'info', rep_index: 2 }),
        fault({ fault_key: 'wsq_rom', severity: 'info', rep_index: 2 }),
      ],
    };
    const v = computeVerdict(session(), telemetry);
    expect(v).not.toBeNull();
    expect(v!.line).toBe(
      '2/3 reps counted · 2 form faults · 1 rep not counted · mostly: hold depth not reached',
    );
    expect(v!.tone).toBe('attention');
  });

  it('marks critical faults as concern', () => {
    const telemetry: SessionTelemetryOut = {
      rep_scores: [{ rep_index: 0, counted: true, quality_score: 70, fault_codes: [] }],
      faults: [fault({ severity: 'critical' })],
    };
    expect(computeVerdict(session(), telemetry)!.tone).toBe('concern');
  });

  it('is good when everything counted and no faults', () => {
    const telemetry: SessionTelemetryOut = {
      rep_scores: [
        { rep_index: 0, counted: true, quality_score: 95, fault_codes: [] },
        { rep_index: 1, counted: true, quality_score: 88, fault_codes: [] },
      ],
      faults: [],
    };
    const v = computeVerdict(session(), telemetry)!;
    expect(v.tone).toBe('good');
    expect(v.line).toBe('2/2 reps counted');
  });

  it('falls back to summary + rep_results for pre-telemetry sessions', () => {
    const s = session({
      summary: { completedReps: 8, targetReps: 10, formViolationCounts: { too_fast: 2 } },
      rep_results: [
        { id: 'r1', rep_index: 0, peak_angle: 150, valid: true, violations: [] },
        { id: 'r2', rep_index: 1, peak_angle: 155, valid: false, violations: ['too_fast'] },
      ],
    });
    const v = computeVerdict(s, null)!;
    expect(v.countedReps).toBe(8);
    expect(v.totalReps).toBe(10);
    expect(v.faultCount).toBe(2);
    expect(v.tone).toBe('attention');
  });

  it('returns null when there is nothing to judge', () => {
    expect(computeVerdict(session(), null)).toBeNull();
    expect(computeVerdict(session(), { faults: [], rep_scores: [] })).toBeNull();
  });
});

describe('qualityTone', () => {
  it('bands scores', () => {
    expect(qualityTone(95)).toBe('good');
    expect(qualityTone(80)).toBe('good');
    expect(qualityTone(50)).toBe('ok');
    expect(qualityTone(10)).toBe('poor');
  });
});
