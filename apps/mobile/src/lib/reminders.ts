/**
 * Daily exercise reminders (expo-notifications).
 *
 * Schedule choice: one local notification per required daily session,
 * where "required sessions" = the highest `frequency_per_day` across the
 * active plan's items (a patient can do several items in one sitting —
 * nagging once per item would spam them). Times are spread evenly across
 * waking hours 09:00–19:00; when the plan is missing/empty a single
 * 09:00 reminder is scheduled.
 *
 * Taps deep-link into the app: the notification payload carries
 * `data.url = '/home'` and `handleReminderResponse` pushes it via the
 * expo-router scheme (physiomirror://). Reschedule on plan refresh or when
 * the settings toggle flips; everything is local — no push server.
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { router } from 'expo-router';

import i18n from '../i18n';
import type { PlanOut } from './client';
import { getPref, PREF_REMINDERS, setPref } from './storage';

const ANDROID_CHANNEL = 'exercise-reminders';

/** First/last reminder slot (24h, local time). */
const WINDOW_START_HOUR = 9;
const WINDOW_END_HOUR = 19;

export interface ReminderTime {
  hour: number;
  minute: number;
}

/** One-time setup: foreground presentation + Android channel. */
export async function setupNotificationHandling(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldPlaySound: false,
        shouldSetBadge: false,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL, {
      name: i18n.t('settings.reminders'),
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }
}

/** Ask for notification permission (resolves false when denied). */
export async function ensureReminderPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  const requested = await Notifications.requestPermissionsAsync();
  return requested.granted;
}

/**
 * Reminder times for a plan: max `frequency_per_day` across items, spread
 * evenly between 09:00 and 19:00. Defaults to a single 09:00 reminder.
 */
export function reminderTimesForPlan(plan: PlanOut | null | undefined): ReminderTime[] {
  const perDay = Math.max(1, ...(plan?.items ?? []).map((item) => item.frequency_per_day || 1));
  const count = Math.min(perDay, 8); // sanity cap
  if (count === 1) return [{ hour: WINDOW_START_HOUR, minute: 0 }];
  const span = WINDOW_END_HOUR - WINDOW_START_HOUR;
  return Array.from({ length: count }, (_, i) => ({
    hour: WINDOW_START_HOUR + Math.round((span * i) / (count - 1)),
    minute: 0,
  }));
}

/** Cancel every scheduled reminder, then schedule the given daily times. */
export async function scheduleReminders(times: ReminderTime[]): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  const content: Notifications.NotificationContentInput = {
    title: i18n.t('reminders.title'),
    body: i18n.t('reminders.body'),
    data: { url: '/home' },
    ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL } : {}),
  };
  for (const { hour, minute } of times) {
    await Notifications.scheduleNotificationAsync({
      content,
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour,
        minute,
        ...(Platform.OS === 'android' ? { channelId: ANDROID_CHANNEL } : {}),
      },
    });
  }
}

export async function cancelReminders(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
}

export async function areRemindersEnabled(): Promise<boolean> {
  return (await getPref(PREF_REMINDERS)) === 'yes';
}

/**
 * Apply the user's toggle + current plan: enabled → permission + schedule;
 * disabled → cancel. Returns whether reminders are now active.
 */
export async function syncReminders(
  enabled: boolean,
  plan: PlanOut | null | undefined,
): Promise<boolean> {
  if (!enabled) {
    await cancelReminders();
    await setPref(PREF_REMINDERS, 'no');
    return false;
  }
  const granted = await ensureReminderPermission();
  if (!granted) {
    await setPref(PREF_REMINDERS, 'no');
    return false;
  }
  await setPref(PREF_REMINDERS, 'yes');
  await scheduleReminders(reminderTimesForPlan(plan));
  return true;
}

/** Re-schedule from the stored preference — call when the plan refreshes. */
export async function rescheduleIfEnabled(plan: PlanOut | null | undefined): Promise<void> {
  if (await areRemindersEnabled()) {
    await scheduleReminders(reminderTimesForPlan(plan));
  }
}

/**
 * Subscribe to notification taps: deep-links `data.url` (default /home)
 * through the router. Returns the unsubscribe function.
 */
export function handleReminderResponse(): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener((response) => {
    const url = response.notification.request.content.data?.url;
    router.push(typeof url === 'string' ? url : '/home');
  });
  return () => sub.remove();
}
