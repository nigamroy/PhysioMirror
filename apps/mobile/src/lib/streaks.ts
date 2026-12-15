/**
 * Engagement helpers — pure functions over session/plan data.
 *
 * No React, no fetch: everything here is unit-testable in isolation. The
 * weekly-adherence math mirrors the backend `/analytics/adherence` rule
 * (planned = frequency_per_day × overlap days with the plan window) so the
 * home-screen streak card agrees with the progress screen's numbers.
 */

/** Minimal session shape needed for streak/adherence math. */
export interface SessionDayLike {
  /** ISO date-time the session started. */
  started_at: string;
  completed: boolean;
  /** Needed to attribute sessions to plan items for done-for-day checks. */
  plan_item_id?: string | null;
}

/** Minimal plan-item shape for adherence/done-for-day math. */
export interface PlanItemLike {
  id: string;
  frequency_per_day: number;
}

/** Minimal plan shape (PlanOut satisfies this structurally). */
export interface PlanLike {
  start_date: string;
  end_date: string | null;
  items: PlanItemLike[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** yyyy-mm-dd in LOCAL time (the analytics endpoints take local dates too). */
export function isoDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Parse a yyyy-mm-dd plan date into a local-time Date (midnight). */
function parseIsoDay(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** Midnight local time of `d`. */
function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

/** Monday 00:00 local of the week containing `d` (weeks start Monday). */
export function weekStart(d: Date): Date {
  const day = startOfDay(d);
  // JS: Sunday = 0 → shift so Monday is the week's start.
  return addDays(day, -((day.getDay() + 6) % 7));
}

/** Set of local days (yyyy-mm-dd) with at least one completed session. */
export function completedDays(sessions: SessionDayLike[]): Set<string> {
  const days = new Set<string>();
  for (const s of sessions) {
    if (!s.completed) continue;
    const when = new Date(s.started_at);
    if (Number.isNaN(when.getTime())) continue;
    days.add(isoDay(when));
  }
  return days;
}

/**
 * Current consecutive-day streak: how many days in a row (ending today)
 * have at least one completed session. Today-without-a-session does NOT
 * break the streak — the day isn't over yet — counting then starts from
 * yesterday. A fully missed day ends the run.
 */
export function computeStreak(sessions: SessionDayLike[], now: Date = new Date()): number {
  const days = completedDays(sessions);
  let cursor = startOfDay(now);
  if (!days.has(isoDay(cursor))) cursor = addDays(cursor, -1);
  let streak = 0;
  while (days.has(isoDay(cursor))) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export interface WeeklyAdherence {
  /** Sessions completed this week (Mon → today). */
  completed: number;
  /** Sessions the plan prescribes for Mon → today. */
  scheduled: number;
  /** completed/scheduled as a percentage (0 when nothing is scheduled). */
  pct: number;
}

/**
 * This-week adherence: completed vs scheduled sessions for Mon → today.
 *
 * Scheduled mirrors the backend adherence endpoint: for each plan item,
 * `frequency_per_day × overlap days` between the plan window and the
 * week-so-far. Sessions marked completed and started within the week count
 * toward `completed` (extra sessions above plan count too, like the API).
 */
export function weeklyAdherence(
  sessions: SessionDayLike[],
  plan: PlanLike | null | undefined,
  now: Date = new Date(),
): WeeklyAdherence {
  const monday = weekStart(now);
  const today = startOfDay(now);

  let scheduled = 0;
  if (plan) {
    const planStart = parseIsoDay(plan.start_date);
    const planEnd = plan.end_date !== null ? parseIsoDay(plan.end_date) : today;
    const overlapStart = planStart > monday ? planStart : monday;
    const overlapEnd = planEnd < today ? planEnd : today;
    const days = Math.max(
      Math.round((overlapEnd.getTime() - overlapStart.getTime()) / DAY_MS) + 1,
      0,
    );
    for (const item of plan.items) {
      scheduled += item.frequency_per_day * days;
    }
  }

  const weekEnd = addDays(today, 1);
  const completed = sessions.filter((s) => {
    if (!s.completed) return false;
    const when = new Date(s.started_at);
    return !Number.isNaN(when.getTime()) && when >= monday && when < weekEnd;
  }).length;

  const pct = scheduled > 0 ? Math.round((100 * completed) / scheduled) : 0;
  return { completed, scheduled, pct };
}

/**
 * Done-for-day check: true when every plan item has at least
 * `frequency_per_day` completed sessions started today. Returns false for
 * an empty/missing plan so callers can distinguish "no plan" from "done".
 */
export function planDoneForToday(
  plan: PlanLike | null | undefined,
  sessions: SessionDayLike[],
  now: Date = new Date(),
): boolean {
  if (!plan || plan.items.length === 0) return false;
  const todayKey = isoDay(now);
  const doneToday = new Map<string, number>();
  for (const s of sessions) {
    if (!s.completed || s.plan_item_id == null) continue;
    const when = new Date(s.started_at);
    if (Number.isNaN(when.getTime()) || isoDay(when) !== todayKey) continue;
    doneToday.set(s.plan_item_id, (doneToday.get(s.plan_item_id) ?? 0) + 1);
  }
  return plan.items.every((item) => (doneToday.get(item.id) ?? 0) >= item.frequency_per_day);
}

export interface SessionDayGroup<T> {
  /** Local yyyy-mm-dd the group covers. */
  day: string;
  sessions: T[];
}

/**
 * Group sessions (any order) into newest-first day buckets; sessions inside
 * each bucket stay newest-first. Keyed on the session's LOCAL start day.
 */
export function groupSessionsByDay<T extends { started_at: string }>(
  sessions: T[],
): SessionDayGroup<T>[] {
  const byDay = new Map<string, T[]>();
  for (const s of sessions) {
    const when = new Date(s.started_at);
    if (Number.isNaN(when.getTime())) continue;
    const key = isoDay(when);
    const bucket = byDay.get(key);
    if (bucket) bucket.push(s);
    else byDay.set(key, [s]);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? 1 : -1))
    .map(([day, bucket]) => ({
      day,
      sessions: [...bucket].sort((a, b) => (a.started_at < b.started_at ? 1 : -1)),
    }));
}
