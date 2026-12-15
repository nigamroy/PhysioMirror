/**
 * Achievement/badge computation — pure functions over session history.
 *
 * Badges are derived client-side from the sessions the patient has
 * already synced (`listSessions`) plus their pain entries
 * (`listPainEntries`). No React, no fetch: everything here is unit-testable.
 *
 * Framing is motivational only — badges celebrate effort and consistency,
 * never clinical outcomes ("comfortable session", not "pain-free cured").
 */
import { completedDays } from './streaks';

/** Minimal session shape needed for badge math (SessionOut satisfies it). */
export interface AchievementSessionLike {
  /** Session id — needed to link pain entries for the comfort badge. */
  id?: string;
  started_at: string;
  completed: boolean;
  summary?: { [key: string]: unknown } | null;
}

/** Minimal pain-entry shape (PainEntryOut satisfies it). */
export interface AchievementPainLike {
  session_id: string | null;
  timing: string;
  score: number;
}

export type AchievementId =
  | 'first_session'
  | 'sessions_5'
  | 'streak_3'
  | 'streak_7'
  | 'reps_10'
  | 'reps_50'
  | 'reps_100'
  | 'comfortable_session'
  | 'rom_personal_best';

export const ACHIEVEMENT_IDS: AchievementId[] = [
  'first_session',
  'sessions_5',
  'streak_3',
  'streak_7',
  'reps_10',
  'reps_50',
  'reps_100',
  'comfortable_session',
  'rom_personal_best',
];

export interface BadgeProgress {
  id: AchievementId;
  unlocked: boolean;
  /** Raw progress toward the goal (sessions / days / reps / flag). */
  current: number;
  /** Goal value — `current >= target` for every count-based badge. */
  target: number;
  /** 0..1 fill for progress UI (always 1 when unlocked). */
  progress: number;
  /** ISO timestamp/day the badge was earned; null while locked. */
  earnedAt: string | null;
}

/** Completed sessions with a parseable start time, oldest first. */
function completedSorted(sessions: AchievementSessionLike[]): AchievementSessionLike[] {
  return sessions
    .filter((s) => s.completed && !Number.isNaN(new Date(s.started_at).getTime()))
    .sort((a, b) => (a.started_at < b.started_at ? -1 : 1));
}

/** summary.completedReps when present and numeric. */
function completedReps(session: AchievementSessionLike): number {
  const value = session.summary?.['completedReps'];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** summary.peakAngleDeg when present and numeric. */
function peakAngle(session: AchievementSessionLike): number | null {
  const value = session.summary?.['peakAngleDeg'];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Whole days between two local yyyy-mm-dd strings. */
function dayDiff(a: string, b: string): number {
  const parse = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1).getTime();
  };
  return Math.round((parse(b) - parse(a)) / (24 * 60 * 60 * 1000));
}

/**
 * Longest run of consecutive days in `days` (any order, deduplicated).
 * Returns its length and the end day.
 */
function longestRun(days: Set<string>): { length: number; end: string | null } {
  const sorted = [...days].sort();
  let run = 0;
  let prev: string | null = null;
  const best = { length: 0, end: null as string | null };
  for (const day of sorted) {
    run = prev !== null && dayDiff(prev, day) === 1 ? run + 1 : 1;
    if (run > best.length) {
      best.length = run;
      best.end = day;
    }
    prev = day;
  }
  return best;
}

/** End day of the FIRST run that reaches `target` consecutive days. */
function firstStreakReach(days: Set<string>, target: number): string | null {
  const sorted = [...days].sort();
  let run = 0;
  let prev: string | null = null;
  for (const day of sorted) {
    run = prev !== null && dayDiff(prev, day) === 1 ? run + 1 : 1;
    if (run >= target) return day;
    prev = day;
  }
  return null;
}

function makeBadge(
  id: AchievementId,
  current: number,
  target: number,
  earnedAt: string | null,
): BadgeProgress {
  const unlocked = target > 0 && current >= target;
  return {
    id,
    unlocked,
    current,
    target,
    progress: target > 0 ? Math.min(current / target, 1) : 0,
    earnedAt: unlocked ? earnedAt : null,
  };
}

/**
 * Compute every badge's state from session history + pain entries.
 *
 * - Session/streak/rep badges count completed sessions only.
 * - `comfortable_session` needs a completed session whose linked
 *   'before' pain entry scored 0 (recorded as comfortable going in).
 * - `rom_personal_best` unlocks when a later session beats the peak
 *   angle recorded in the patient's first session with ROM data —
 *   i.e. they improved on their own best, not on a clinical threshold.
 */
export function computeAchievements(
  sessions: AchievementSessionLike[],
  painEntries: AchievementPainLike[] = [],
): BadgeProgress[] {
  const completed = completedSorted(sessions);
  const days = completedDays(completed);
  const best = longestRun(days);

  // Cumulative completed reps, oldest first — used to find the crossing
  // session for each rep badge's earnedAt.
  const repTimeline: { at: string; total: number }[] = [];
  let totalReps = 0;
  for (const s of completed) {
    totalReps += completedReps(s);
    repTimeline.push({ at: s.started_at, total: totalReps });
  }
  const repCrossAt = (target: number): string | null =>
    repTimeline.find((point) => point.total >= target)?.at ?? null;

  const streakBadge = (id: AchievementId, target: number): BadgeProgress =>
    makeBadge(id, best.length, target, firstStreakReach(days, target));

  // Comfortable session: completed session with a 'before' score of 0.
  const comfortableIds = new Set(
    painEntries
      .filter((e) => e.session_id !== null && e.timing === 'before' && e.score === 0)
      .map((e) => e.session_id),
  );
  const comfortable = completed.find((s) => s.id !== undefined && comfortableIds.has(s.id));

  // ROM personal best: first recorded peak is the baseline; unlock when a
  // LATER session beats it (strictly greater, strictly newer).
  const withRom = completed
    .map((s) => ({ at: s.started_at, peak: peakAngle(s) }))
    .filter((p): p is { at: string; peak: number } => p.peak !== null);
  let romEarnedAt: string | null = null;
  if (withRom.length > 1) {
    let baseline = withRom[0].peak;
    for (const point of withRom.slice(1)) {
      if (point.peak > baseline) {
        romEarnedAt = point.at;
        break;
      }
      baseline = Math.max(baseline, point.peak);
    }
  }

  return [
    makeBadge('first_session', completed.length, 1, completed[0]?.started_at ?? null),
    makeBadge('sessions_5', completed.length, 5, completed[4]?.started_at ?? null),
    streakBadge('streak_3', 3),
    streakBadge('streak_7', 7),
    makeBadge('reps_10', totalReps, 10, repCrossAt(10)),
    makeBadge('reps_50', totalReps, 50, repCrossAt(50)),
    makeBadge('reps_100', totalReps, 100, repCrossAt(100)),
    makeBadge('comfortable_session', comfortable ? 1 : 0, 1, comfortable?.started_at ?? null),
    makeBadge('rom_personal_best', romEarnedAt ? 1 : 0, 1, romEarnedAt),
  ];
}

/** Count of unlocked badges — for the home-screen 'Achievements' row. */
export function unlockedCount(badges: BadgeProgress[]): number {
  return badges.filter((b) => b.unlocked).length;
}
