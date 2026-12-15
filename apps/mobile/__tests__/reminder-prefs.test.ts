import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as Notifications from 'expo-notifications';

import {
  applyReminderSchedule,
  formatReminderTime,
  getReminderTimePref,
  parseReminderTime,
  PREF_REMINDER_TIME,
  presetIdForTime,
  setReminderTimePref,
  spreadFromStart,
} from '../src/lib/reminderPrefs';
import { PREF_REMINDERS } from '../src/lib/storage';
import { ACTIVE_PLAN } from '../testing/helpers';

const scheduleMock = jest.mocked(Notifications.scheduleNotificationAsync);

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
});

describe('parseReminderTime / formatReminderTime', () => {
  test('parses HH:MM values', () => {
    expect(parseReminderTime('08:30')).toEqual({ hour: 8, minute: 30 });
    expect(parseReminderTime('18:00')).toEqual({ hour: 18, minute: 0 });
  });

  test('rejects auto / malformed / out-of-range values', () => {
    expect(parseReminderTime('auto')).toBeNull();
    expect(parseReminderTime(null)).toBeNull();
    expect(parseReminderTime('eight')).toBeNull();
    expect(parseReminderTime('25:00')).toBeNull();
    expect(parseReminderTime('10:75')).toBeNull();
  });

  test('format round-trips', () => {
    expect(formatReminderTime({ hour: 8, minute: 5 })).toBe('08:05');
  });
});

describe('spreadFromStart', () => {
  test('single session lands exactly on the anchor', () => {
    expect(spreadFromStart(1, { hour: 8, minute: 0 })).toEqual([{ hour: 8, minute: 0 }]);
  });

  test('spreads evenly from the anchor to 22:00', () => {
    expect(spreadFromStart(2, { hour: 8, minute: 0 })).toEqual([
      { hour: 8, minute: 0 },
      { hour: 22, minute: 0 },
    ]);
    expect(spreadFromStart(3, { hour: 18, minute: 0 })).toEqual([
      { hour: 18, minute: 0 },
      { hour: 20, minute: 0 },
      { hour: 22, minute: 0 },
    ]);
  });

  test('keeps ≥1h gaps and never wraps past midnight', () => {
    // 6 sessions from 20:00 → only 4 slots fit (20–23).
    const times = spreadFromStart(6, { hour: 20, minute: 0 });
    expect(times).toEqual([
      { hour: 20, minute: 0 },
      { hour: 21, minute: 0 },
      { hour: 22, minute: 0 },
      { hour: 23, minute: 0 },
    ]);
    // A very late anchor still yields at least the anchored reminder.
    expect(spreadFromStart(4, { hour: 23, minute: 30 })).toEqual([{ hour: 23, minute: 30 }]);
  });
});

describe('preference storage', () => {
  test('null stores auto and reads back as null', async () => {
    await setReminderTimePref(null);
    expect(await AsyncStorage.getItem(PREF_REMINDER_TIME)).toBe('auto');
    expect(await getReminderTimePref()).toBeNull();
    expect(presetIdForTime(null)).toBe('auto');
  });

  test('time pref round-trips and maps to a preset id', async () => {
    await setReminderTimePref({ hour: 18, minute: 0 });
    expect(await getReminderTimePref()).toEqual({ hour: 18, minute: 0 });
    expect(presetIdForTime({ hour: 18, minute: 0 })).toBe('evening');
    expect(presetIdForTime({ hour: 12, minute: 30 })).toBe('midday');
    expect(presetIdForTime({ hour: 8, minute: 0 })).toBe('morning');
    expect(presetIdForTime({ hour: 7, minute: 15 })).toBe('auto');
  });
});

describe('applyReminderSchedule', () => {
  test('no-ops when reminders are disabled', async () => {
    expect(await applyReminderSchedule(ACTIVE_PLAN)).toBe(false);
    expect(scheduleMock).not.toHaveBeenCalled();
  });

  test('enabled + auto → plan-derived times (09:00 / 19:00)', async () => {
    await AsyncStorage.setItem(PREF_REMINDERS, 'yes');
    expect(await applyReminderSchedule(ACTIVE_PLAN)).toBe(true);
    const hours = scheduleMock.mock.calls.map((call) => (call[0].trigger as { hour: number }).hour);
    expect(hours).toEqual([9, 19]);
  });

  test('enabled + anchor pref → spread starts at the anchor', async () => {
    await AsyncStorage.setItem(PREF_REMINDERS, 'yes');
    await setReminderTimePref({ hour: 8, minute: 0 });
    expect(await applyReminderSchedule(ACTIVE_PLAN)).toBe(true);
    const hours = scheduleMock.mock.calls.map((call) => (call[0].trigger as { hour: number }).hour);
    expect(hours).toEqual([8, 22]);
  });
});
