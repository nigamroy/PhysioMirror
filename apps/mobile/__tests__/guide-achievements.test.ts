import { beforeEach, describe, expect, test } from '@jest/globals';

import {
  ACHIEVEMENT_IDS,
  computeAchievements,
  unlockedCount,
  type AchievementPainLike,
  type AchievementSessionLike,
} from '../src/lib/achievements';

let counter = 0;
function session(
  day: string,
  opts: { reps?: number; peak?: number; completed?: boolean } = {},
): AchievementSessionLike {
  counter += 1;
  return {
    id: `s-${counter}`,
    started_at: `${day}T08:00:00`,
    completed: opts.completed ?? true,
    summary: {
      completedReps: opts.reps ?? 8,
      peakAngleDeg: opts.peak ?? 150,
    },
  };
}

function badge(id: string, sessions: AchievementSessionLike[], pain: AchievementPainLike[] = []) {
  return computeAchievements(sessions, pain).find((b) => b.id === id)!;
}

beforeEach(() => {
  counter = 0;
});

describe('computeAchievements', () => {
  test('covers every declared badge id in a stable order', () => {
    const badges = computeAchievements([]);
    expect(badges.map((b) => b.id)).toEqual(ACHIEVEMENT_IDS);
  });

  test('empty history leaves every badge locked at zero progress', () => {
    for (const b of computeAchievements([])) {
      expect(b.unlocked).toBe(false);
      expect(b.progress).toBe(0);
      expect(b.earnedAt).toBeNull();
    }
    expect(unlockedCount(computeAchievements([]))).toBe(0);
  });

  test('first_session unlocks with the session date; sessions_5 stays partial', () => {
    const one = session('2025-03-03');
    const first = badge('first_session', [one]);
    expect(first.unlocked).toBe(true);
    expect(first.earnedAt).toBe(one.started_at);

    const five = badge('sessions_5', [one]);
    expect(five.unlocked).toBe(false);
    expect(five.current).toBe(1);
    expect(five.target).toBe(5);
    expect(five.progress).toBeCloseTo(0.2);
  });

  test('sessions_5 unlocks on the fifth completed session only', () => {
    const days = ['2025-03-01', '2025-03-02', '2025-03-03', '2025-03-04', '2025-03-05'];
    const four = days.slice(0, 4).map((d) => session(d));
    const five = days.map((d) => session(d));
    expect(badge('sessions_5', four).unlocked).toBe(false);
    const unlocked = badge('sessions_5', five);
    expect(unlocked.unlocked).toBe(true);
    expect(unlocked.earnedAt).toBe(five[4].started_at);
  });

  test('incomplete or undated sessions never count', () => {
    const weird: AchievementSessionLike[] = [
      { started_at: '2025-03-01T08:00:00', completed: false, summary: {} },
      { started_at: 'not-a-date', completed: true, summary: {} },
    ];
    expect(badge('first_session', weird).unlocked).toBe(false);
  });

  test('streak badges track the longest consecutive-day run', () => {
    const sessions = [
      session('2025-03-01'),
      session('2025-03-02'),
      session('2025-03-03'),
      session('2025-03-05'), // gap — run stays at 3
    ];
    const s3 = badge('streak_3', sessions);
    expect(s3.unlocked).toBe(true);
    expect(s3.earnedAt).toBe('2025-03-03');

    const s7 = badge('streak_7', sessions);
    expect(s7.unlocked).toBe(false);
    expect(s7.current).toBe(3);
    expect(s7.progress).toBeCloseTo(3 / 7);
  });

  test('rep badges accumulate completedReps across sessions', () => {
    const sessions = [
      session('2025-03-01', { reps: 6 }),
      session('2025-03-02', { reps: 6 }),
      session('2025-03-03', { reps: 40 }),
    ];
    const r10 = badge('reps_10', sessions);
    expect(r10.unlocked).toBe(true);
    expect(r10.earnedAt).toBe(sessions[1].started_at); // 6+6 crosses 10
    expect(badge('reps_50', sessions).unlocked).toBe(true);
    const r100 = badge('reps_100', sessions);
    expect(r100.unlocked).toBe(false);
    expect(r100.current).toBe(52);
  });

  test('comfortable_session needs a before-entry scoring 0 on a completed session', () => {
    const s = session('2025-03-01');
    // 'after' score of 0 doesn't qualify — only the before score counts.
    expect(
      badge('comfortable_session', [s], [{ session_id: s.id!, timing: 'after', score: 0 }])
        .unlocked,
    ).toBe(false);
    expect(
      badge('comfortable_session', [s], [{ session_id: s.id!, timing: 'before', score: 3 }])
        .unlocked,
    ).toBe(false);
    const comfy = badge(
      'comfortable_session',
      [s],
      [{ session_id: s.id!, timing: 'before', score: 0 }],
    );
    expect(comfy.unlocked).toBe(true);
    expect(comfy.earnedAt).toBe(s.started_at);
  });

  test('rom_personal_best unlocks only when a later session beats the first peak', () => {
    const improved = [session('2025-03-01', { peak: 150 }), session('2025-03-02', { peak: 160 })];
    const best = badge('rom_personal_best', improved);
    expect(best.unlocked).toBe(true);
    expect(best.earnedAt).toBe(improved[1].started_at);

    const regressed = [session('2025-03-01', { peak: 160 }), session('2025-03-02', { peak: 150 })];
    expect(badge('rom_personal_best', regressed).unlocked).toBe(false);
    // One session alone can never unlock it — there is nothing to beat.
    expect(badge('rom_personal_best', improved.slice(0, 1)).unlocked).toBe(false);
  });

  test('unlockedCount tallies only earned badges', () => {
    const sessions = [session('2025-03-01')];
    expect(unlockedCount(computeAchievements(sessions))).toBe(1); // first_session
  });
});
