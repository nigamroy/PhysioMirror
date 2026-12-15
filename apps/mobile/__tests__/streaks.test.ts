import { describe, expect, test } from '@jest/globals';

import {
  computeStreak,
  groupSessionsByDay,
  planDoneForToday,
  weeklyAdherence,
  type PlanLike,
  type SessionDayLike,
} from '../src/lib/streaks';

/** Fixed "now" for deterministic tests: Wednesday 2025-06-11 12:00 local. */
const NOW = new Date(2025, 5, 11, 12, 0, 0);

function sessionOn(day: Date, completed = true, planItemId = 'item-1'): SessionDayLike {
  return {
    started_at: day.toISOString(),
    completed,
    plan_item_id: planItemId,
  };
}

const PLAN: PlanLike = {
  start_date: '2025-06-01',
  end_date: '2025-06-30',
  items: [
    { id: 'item-1', frequency_per_day: 2 },
    { id: 'item-2', frequency_per_day: 1 },
  ],
};

describe('computeStreak', () => {
  test('counts consecutive completed days ending today', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 11, 8)), // today
      sessionOn(new Date(2025, 5, 10, 8)),
      sessionOn(new Date(2025, 5, 9, 8)),
      sessionOn(new Date(2025, 5, 7, 8)), // gap on the 8th breaks the run
    ];
    expect(computeStreak(sessions, NOW)).toBe(3);
  });

  test('today without a session keeps yesterday-ending streak alive', () => {
    const sessions = [sessionOn(new Date(2025, 5, 10, 8)), sessionOn(new Date(2025, 5, 9, 8))];
    expect(computeStreak(sessions, NOW)).toBe(2);
  });

  test('a fully missed day ends the streak', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 9, 8)), // yesterday (10th) missed
    ];
    expect(computeStreak(sessions, NOW)).toBe(0);
  });

  test('incomplete sessions do not count', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 11, 8), false),
      sessionOn(new Date(2025, 5, 10, 8), false),
    ];
    expect(computeStreak(sessions, NOW)).toBe(0);
  });
});

describe('weeklyAdherence', () => {
  test('scheduled = frequency × overlap days for the week so far', () => {
    // Mon 9th → Wed 11th = 3 days; items at 2×/day and 1×/day → 9 planned.
    const stats = weeklyAdherence([], PLAN, NOW);
    expect(stats.scheduled).toBe(9);
    expect(stats.completed).toBe(0);
    expect(stats.pct).toBe(0);
  });

  test('counts completed sessions inside the week only', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 10, 8)), // in week
      sessionOn(new Date(2025, 5, 11, 9)), // in week
      sessionOn(new Date(2025, 5, 8, 8)), // Sunday — previous week
      sessionOn(new Date(2025, 5, 10, 10), false), // not completed
    ];
    const stats = weeklyAdherence(sessions, PLAN, NOW);
    expect(stats.completed).toBe(2);
    expect(stats.pct).toBe(Math.round((100 * 2) / 9));
  });

  test('no plan → nothing scheduled', () => {
    const stats = weeklyAdherence([sessionOn(new Date(2025, 5, 10, 8))], null, NOW);
    expect(stats.scheduled).toBe(0);
    expect(stats.completed).toBe(1);
    expect(stats.pct).toBe(0);
  });

  test('plan window bounds the scheduled days', () => {
    const shortPlan: PlanLike = {
      start_date: '2025-06-11', // only today overlaps the week
      end_date: '2025-06-11',
      items: [{ id: 'item-1', frequency_per_day: 2 }],
    };
    expect(weeklyAdherence([], shortPlan, NOW).scheduled).toBe(2);
  });
});

describe('planDoneForToday', () => {
  test('true only when every item hits its frequency today', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 11, 8), true, 'item-1'),
      sessionOn(new Date(2025, 5, 11, 9), true, 'item-1'),
      sessionOn(new Date(2025, 5, 11, 10), true, 'item-2'),
    ];
    expect(planDoneForToday(PLAN, sessions, NOW)).toBe(true);
    expect(planDoneForToday(PLAN, sessions.slice(0, 2), NOW)).toBe(false);
  });

  test('yesterday’s sessions do not count toward today', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 10, 8), true, 'item-1'),
      sessionOn(new Date(2025, 5, 10, 9), true, 'item-1'),
      sessionOn(new Date(2025, 5, 10, 10), true, 'item-2'),
    ];
    expect(planDoneForToday(PLAN, sessions, NOW)).toBe(false);
  });

  test('empty or missing plan is never "done"', () => {
    expect(planDoneForToday(null, [], NOW)).toBe(false);
    expect(planDoneForToday({ ...PLAN, items: [] }, [], NOW)).toBe(false);
  });
});

describe('groupSessionsByDay', () => {
  test('buckets sessions newest-first, ordered by day descending', () => {
    const sessions = [
      sessionOn(new Date(2025, 5, 10, 8)),
      sessionOn(new Date(2025, 5, 11, 9)),
      sessionOn(new Date(2025, 5, 10, 18)),
    ];
    const groups = groupSessionsByDay(sessions);
    expect(groups.map((g) => g.day)).toEqual(['2025-06-11', '2025-06-10']);
    expect(groups[1].sessions).toHaveLength(2);
    // Newest first inside the day bucket.
    expect(groups[1].sessions[0].started_at > groups[1].sessions[1].started_at).toBe(true);
  });
});
