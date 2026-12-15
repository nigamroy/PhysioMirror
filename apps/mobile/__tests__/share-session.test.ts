import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { Share } from 'react-native';

import i18n from '../src/i18n';
import type { PainEntryOut, SessionOut } from '../src/lib/client';
import {
  buildSessionShareText,
  sessionQualityPercent,
  shareSessionSummary,
} from '../src/lib/shareSession';
import { SESSION } from '../testing/helpers';

const t = i18n.t.bind(i18n);

const SESSION_WITH_REPS: SessionOut = {
  ...SESSION,
  rep_results: [
    { id: 'r1', rep_index: 1, peak_angle: 150, valid: true, violations: [] },
    { id: 'r2', rep_index: 2, peak_angle: 158, valid: false, violations: ['SPEED_EXCEEDED'] },
    { id: 'r3', rep_index: 3, peak_angle: 155, valid: true, violations: [] },
    { id: 'r4', rep_index: 4, peak_angle: 140, valid: true, violations: [] },
  ],
};

const PAIN: PainEntryOut[] = [
  {
    id: 'p1',
    patient_id: SESSION.patient_id,
    session_id: SESSION.id,
    timing: 'before',
    score: 3,
    note: null,
    location: 'left_knee',
    created_at: '2025-01-10T07:55:00Z',
  },
  {
    id: 'p2',
    patient_id: SESSION.patient_id,
    session_id: SESSION.id,
    timing: 'after',
    score: 5,
    note: null,
    location: null,
    created_at: '2025-01-10T08:15:00Z',
  },
];

beforeEach(() => {
  jest.restoreAllMocks();
});

describe('sessionQualityPercent', () => {
  test('percent of valid reps, rounded', () => {
    expect(sessionQualityPercent(SESSION_WITH_REPS)).toBe(75);
  });

  test('null when the session has no rep rows', () => {
    expect(sessionQualityPercent(SESSION)).toBeNull();
  });
});

describe('buildSessionShareText', () => {
  test('includes exercise, date, reps, quality, pain and duration lines', () => {
    const text = buildSessionShareText(t, SESSION_WITH_REPS, {
      exerciseName: 'Seated Knee Extension',
      painEntries: PAIN,
    });
    const lines = text.split('\n');
    expect(lines[0]).toBe('Session summary');
    expect(lines[1]).toBe('Exercise: Seated Knee Extension');
    expect(text).toContain('Date: ');
    expect(text).toContain('Reps: 8 of 10');
    expect(text).toContain('Quality: 75%');
    expect(text).toContain('Pain: 3 before · 5 after');
    // 08:00 → 08:12 = 12 minutes.
    expect(text).toContain('Duration: 12:00');
  });

  test('omits optional lines when the data is absent', () => {
    const open: SessionOut = { ...SESSION, ended_at: null, rep_results: [] };
    const text = buildSessionShareText(t, open, { exerciseName: 'Heel Slide' });
    expect(text).not.toContain('Quality:');
    expect(text).not.toContain('Pain:');
    expect(text).not.toContain('Duration:');
    expect(text).toContain('Reps: 8 of 10');
  });
});

describe('shareSessionSummary', () => {
  test('opens the OS share sheet with the formatted message', async () => {
    const shareSpy = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' } as never);

    await shareSessionSummary(t, SESSION_WITH_REPS, {
      exerciseName: 'Seated Knee Extension',
      painEntries: PAIN,
    });

    expect(shareSpy).toHaveBeenCalledTimes(1);
    const arg = shareSpy.mock.calls[0][0] as { message: string };
    expect(arg.message).toContain('Exercise: Seated Knee Extension');
    expect(arg.message).toContain('Quality: 75%');
  });
});
