/**
 * Reminder time-of-day preference.
 *
 * reminders.ts owns enable/disable and derives per-day times from the
 * plan's `frequency_per_day` spread across 09:00–19:00. This module adds an
 * optional user-anchored variant on top: when a time pref is stored, the
 * same number of daily reminders is re-spread starting at that time
 * instead. Stored as 'HH:MM' (or 'auto' = plan spread) under
 * `rc.pref.reminderTime` — reminders.ts is untouched.
 */
import type { PlanOut } from './client';
import {
  areRemindersEnabled,
  reminderTimesForPlan,
  scheduleReminders,
  type ReminderTime,
} from './reminders';
import { getPref, setPref } from './storage';

export const PREF_REMINDER_TIME = 'rc.pref.reminderTime';

/** Preferred end of the spread (22:00 local). */
const LAST_REMINDER_MINUTES = 22 * 60;
/** Hard ceiling — a reminder never lands past 23:59 (no midnight wrap). */
const LAST_SLOT_MINUTES = 23 * 60 + 59;
/** Minimum spacing between reminders. */
const MIN_GAP_MINUTES = 60;

export const REMINDER_TIME_AUTO = 'auto';

export interface ReminderTimePreset {
  /** Stable id — labels live at `account.reminderPreset.<id>`. */
  id: string;
  /** Anchor time, or null for the plan's automatic spread. */
  time: ReminderTime | null;
}

/** Preset anchors offered in settings — 'auto' keeps reminders.ts's
 * plan-derived 09:00–19:00 spread. */
export const REMINDER_TIME_PRESETS: ReminderTimePreset[] = [
  { id: 'auto', time: null },
  { id: 'morning', time: { hour: 8, minute: 0 } },
  { id: 'midday', time: { hour: 12, minute: 30 } },
  { id: 'evening', time: { hour: 18, minute: 0 } },
];

/** Preset matching a stored anchor (defaults to 'auto'). */
export function presetIdForTime(time: ReminderTime | null): string {
  const match = REMINDER_TIME_PRESETS.find(
    (preset) =>
      (preset.time === null && time === null) ||
      (preset.time !== null &&
        time !== null &&
        preset.time.hour === time.hour &&
        preset.time.minute === time.minute),
  );
  return match?.id ?? REMINDER_TIME_AUTO;
}

/** Parse a stored 'HH:MM' pref; anything else (incl. 'auto') → null. */
export function parseReminderTime(raw: string | null): ReminderTime | null {
  if (!raw || raw === REMINDER_TIME_AUTO) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

export function formatReminderTime(time: ReminderTime): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}

/** Stored anchor time, or null for the plan's automatic spread. */
export async function getReminderTimePref(): Promise<ReminderTime | null> {
  return parseReminderTime(await getPref(PREF_REMINDER_TIME));
}

export async function setReminderTimePref(time: ReminderTime | null): Promise<void> {
  await setPref(PREF_REMINDER_TIME, time ? formatReminderTime(time) : REMINDER_TIME_AUTO);
}

/**
 * `count` daily reminder times starting at `start`, spread evenly up to
 * 22:00 with at least an hour between them. When a late anchor + high
 * count can't fit before midnight, the count is trimmed to what fits —
 * reminders never wrap into the next day.
 */
export function spreadFromStart(count: number, start: ReminderTime): ReminderTime[] {
  const requested = Math.max(1, Math.min(8, Math.trunc(count) || 1));
  const startMinutes = start.hour * 60 + start.minute;
  // How many ≥1-hour-spaced slots fit between the anchor and 23:59.
  const fit = Math.max(1, Math.floor((LAST_SLOT_MINUTES - startMinutes) / MIN_GAP_MINUTES) + 1);
  const n = Math.min(requested, fit);
  if (n === 1) return [start];
  const evenGap = Math.floor((LAST_REMINDER_MINUTES - startMinutes) / (n - 1) / 30) * 30;
  const gap = Math.max(MIN_GAP_MINUTES, evenGap);
  return Array.from({ length: n }, (_, i) => {
    const total = startMinutes + gap * i;
    return { hour: Math.floor(total / 60), minute: total % 60 };
  });
}

/**
 * Re-apply the schedule honoring the time pref — call after the pref
 * changes or the plan refreshes. No-op (returns false) when reminders are
 * disabled.
 */
export async function applyReminderSchedule(plan: PlanOut | null | undefined): Promise<boolean> {
  if (!(await areRemindersEnabled())) return false;
  const start = await getReminderTimePref();
  const times = start
    ? spreadFromStart(reminderTimesForPlan(plan).length, start)
    : reminderTimesForPlan(plan);
  await scheduleReminders(times);
  return true;
}
