import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, jest, test } from '@jest/globals';
import { fireEvent, screen, userEvent, waitFor } from '@testing-library/react-native';
import { Alert, Share } from 'react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import SettingsScreen from '../src/app/(app)/settings';
import * as client from '../src/lib/client';
import { PREF_LARGE_TEXT, PREF_VOICE_COACH, PREF_VOICE_RATE } from '../src/lib/exercisePrefs';
import { PREF_REMINDER_TIME } from '../src/lib/reminderPrefs';
import { CONSENT_RECORDING_UPLOAD, PREF_SPEAK_REPS } from '../src/lib/storage';
import { fakeAuth, fakeUser, renderWithProviders } from '../testing/helpers';

// the new copy resolves in tests too.

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  resetMockStores();
  await AsyncStorage.clear();
});

test('settings renders all sections and controls', async () => {
  await renderWithProviders(<SettingsScreen />);

  expect(await screen.findByText('Settings')).toBeTruthy();
  // Language picker still works.
  expect(screen.getByTestId('lang-en')).toBeTruthy();
  expect(screen.getByTestId('lang-hi')).toBeTruthy();
  expect(screen.getByTestId('lang-mr')).toBeTruthy();
  // Account.
  expect(screen.getByTestId('export-button')).toBeTruthy();
  expect(screen.getByTestId('logout-button')).toBeTruthy();
  expect(screen.getByTestId('delete-account-button')).toBeTruthy();
  // Notifications (patient sees reminders + time presets).
  expect(screen.getByTestId('reminders-switch')).toBeTruthy();
  expect(screen.getByTestId('reminder-time-auto')).toBeTruthy();
  expect(screen.getByTestId('reminder-time-evening')).toBeTruthy();
  // Exercise prefs.
  expect(screen.getByTestId('speak-reps-switch')).toBeTruthy();
  expect(screen.getByTestId('voice-coach-switch')).toBeTruthy();
  expect(screen.getByTestId('voice-rate-normal')).toBeTruthy();
  expect(screen.getByTestId('voice-rate-slow')).toBeTruthy();
  expect(screen.getByTestId('large-text-switch')).toBeTruthy();
  expect(screen.getByTestId('pose-model-lite')).toBeTruthy();
  expect(screen.getByTestId('pose-model-full')).toBeTruthy();
  // Privacy link to the account screen.
  expect(screen.getByTestId('privacy-link')).toBeTruthy();
});

test('caregivers do not see the reminder controls', async () => {
  await renderWithProviders(<SettingsScreen />, fakeAuth({ user: fakeUser('caregiver') }));
  await screen.findByText('Settings');
  expect(screen.queryByTestId('reminders-switch')).toBeNull();
  expect(screen.queryByTestId('reminder-time-auto')).toBeNull();
});

test('toggles persist their prefs to AsyncStorage', async () => {
  await renderWithProviders(<SettingsScreen />);

  fireEvent(await screen.findByTestId('speak-reps-switch'), 'onValueChange', true);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_SPEAK_REPS)).toBe('yes');
  });

  fireEvent(screen.getByTestId('voice-coach-switch'), 'onValueChange', false);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_VOICE_COACH)).toBe('no');
  });
});

test('recording-consent toggle persists the flag', async () => {
  await renderWithProviders(<SettingsScreen />);

  const toggle = await screen.findByTestId('recording-consent-switch');
  fireEvent(toggle, 'onValueChange', true);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(CONSENT_RECORDING_UPLOAD)).toBe('yes');
  });

  fireEvent(toggle, 'onValueChange', false);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(CONSENT_RECORDING_UPLOAD)).toBe('no');
  });
});

test('caregivers do not see the recording-consent toggle', async () => {
  await renderWithProviders(<SettingsScreen />, fakeAuth({ user: fakeUser('caregiver') }));
  await screen.findByText('Settings');
  expect(screen.queryByTestId('recording-consent-switch')).toBeNull();
});

test('voice-rate selection persists the pref', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('voice-rate-slow'));
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_VOICE_RATE)).toBe('slow');
  });
  expect(screen.getByTestId('voice-rate-slow').props.accessibilityState?.selected).toBe(true);

  await user.press(screen.getByTestId('voice-rate-normal'));
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_VOICE_RATE)).toBe('normal');
  });
});

test('larger-text toggle persists the pref', async () => {
  await renderWithProviders(<SettingsScreen />);

  fireEvent(await screen.findByTestId('large-text-switch'), 'onValueChange', true);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_LARGE_TEXT)).toBe('yes');
  });

  fireEvent(screen.getByTestId('large-text-switch'), 'onValueChange', false);
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_LARGE_TEXT)).toBe('no');
  });
});

test('pose model selection persists the variant', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('pose-model-full'));
  await waitFor(async () => {
    expect(await AsyncStorage.getItem('rc.pref.poseModelVariant')).toBe('full');
  });
});

test('reminder-time preset persists the anchor', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('reminder-time-evening'));
  await waitFor(async () => {
    expect(await AsyncStorage.getItem(PREF_REMINDER_TIME)).toBe('18:00');
  });
});

test('export fetches the data dump and opens the share sheet', async () => {
  const exportSpy = jest
    .spyOn(client, 'exportMe')
    .mockResolvedValue({ user: { email: 'p@x.dev' } });
  const shareSpy = jest.spyOn(Share, 'share').mockResolvedValue({
    action: 'sharedAction',
  } as never);
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('export-button'));

  await waitFor(() => {
    expect(exportSpy).toHaveBeenCalled();
    expect(shareSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('p@x.dev') }),
    );
  });
});

test('delete account starts the double-confirm dialog', async () => {
  const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('delete-account-button'));

  // First of the two confirmations — the second only opens after
  // pressing the destructive "continue" button.
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const buttons = alertSpy.mock.calls[0][2] ?? [];
  expect(buttons.some((b) => b.style === 'destructive')).toBe(true);
  expect(buttons.some((b) => b.style === 'cancel')).toBe(true);
});

test('privacy row navigates to the account screen', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<SettingsScreen />);

  await user.press(await screen.findByTestId('privacy-link'));
  expect(routerMock.push).toHaveBeenCalledWith('/account');
});
