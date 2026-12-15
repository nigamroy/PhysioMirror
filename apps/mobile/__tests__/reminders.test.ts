import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as Notifications from 'expo-notifications';

import { resetMockStores, routerMock } from '../jest-setup';
import {
  handleReminderResponse,
  reminderTimesForPlan,
  scheduleReminders,
  syncReminders,
} from '../src/lib/reminders';
import type { PlanOut } from '../src/lib/client';
import { ACTIVE_PLAN } from '../testing/helpers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PREF_REMINDERS } from '../src/lib/storage';

const scheduleMock = jest.mocked(Notifications.scheduleNotificationAsync);
const cancelAllMock = jest.mocked(Notifications.cancelAllScheduledNotificationsAsync);
const getPermsMock = jest.mocked(Notifications.getPermissionsAsync);
const requestPermsMock = jest.mocked(Notifications.requestPermissionsAsync);
const responseListenerMock = jest.mocked(Notifications.addNotificationResponseReceivedListener);

beforeEach(async () => {
  jest.clearAllMocks();
  resetMockStores();
  await AsyncStorage.clear();
  getPermsMock.mockResolvedValue({ granted: true, canAskAgain: true } as never);
  requestPermsMock.mockResolvedValue({ granted: true } as never);
});

describe('reminderTimesForPlan', () => {
  test('no plan → a single 09:00 reminder', () => {
    expect(reminderTimesForPlan(null)).toEqual([{ hour: 9, minute: 0 }]);
    expect(reminderTimesForPlan(undefined)).toEqual([{ hour: 9, minute: 0 }]);
  });

  test('times spread across waking hours by max frequency_per_day', () => {
    // ACTIVE_PLAN has a single item with frequency_per_day = 2.
    expect(reminderTimesForPlan(ACTIVE_PLAN)).toEqual([
      { hour: 9, minute: 0 },
      { hour: 19, minute: 0 },
    ]);
  });

  test('three daily sessions → 09:00, 14:00, 19:00', () => {
    const plan: PlanOut = {
      ...ACTIVE_PLAN,
      items: [{ ...ACTIVE_PLAN.items[0], frequency_per_day: 3 }],
    };
    expect(reminderTimesForPlan(plan)).toEqual([
      { hour: 9, minute: 0 },
      { hour: 14, minute: 0 },
      { hour: 19, minute: 0 },
    ]);
  });
});

describe('scheduleReminders', () => {
  test('cancels existing schedules then schedules daily triggers', async () => {
    await scheduleReminders([
      { hour: 9, minute: 0 },
      { hour: 19, minute: 0 },
    ]);

    expect(cancelAllMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock).toHaveBeenCalledTimes(2);
    const hours = scheduleMock.mock.calls.map(
      ([request]) => (request.trigger as { hour: number }).hour,
    );
    expect(hours).toEqual([9, 19]);
    const [first] = scheduleMock.mock.calls;
    expect(first[0].trigger).toMatchObject({ type: 'daily' });
    expect(first[0].content.data).toEqual({ url: '/home' });
  });
});

describe('syncReminders', () => {
  test('enabled + permission granted → schedules and persists pref', async () => {
    const active = await syncReminders(true, ACTIVE_PLAN);

    expect(active).toBe(true);
    expect(scheduleMock).toHaveBeenCalledTimes(2); // frequency_per_day = 2
    expect(await AsyncStorage.getItem(PREF_REMINDERS)).toBe('yes');
  });

  test('enabled + permission denied → cancels nothing, pref stays off', async () => {
    getPermsMock.mockResolvedValue({
      granted: false,
      canAskAgain: true,
    } as never);
    requestPermsMock.mockResolvedValue({ granted: false } as never);

    const active = await syncReminders(true, ACTIVE_PLAN);

    expect(active).toBe(false);
    expect(scheduleMock).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(PREF_REMINDERS)).toBe('no');
  });

  test('disabled → cancels all and persists pref off', async () => {
    const active = await syncReminders(false, ACTIVE_PLAN);

    expect(active).toBe(false);
    expect(cancelAllMock).toHaveBeenCalledTimes(1);
    expect(await AsyncStorage.getItem(PREF_REMINDERS)).toBe('no');
  });
});

describe('handleReminderResponse', () => {
  test('a notification tap deep-links to the payload url', () => {
    let captured: ((response: unknown) => void) | undefined;
    responseListenerMock.mockImplementation((listener) => {
      captured = listener as (response: unknown) => void;
      return { remove: jest.fn() } as never;
    });

    const stop = handleReminderResponse();
    captured?.({
      notification: { request: { content: { data: { url: '/home' } } } },
    });
    expect(routerMock.push).toHaveBeenCalledWith('/home');
    stop();
  });
});
