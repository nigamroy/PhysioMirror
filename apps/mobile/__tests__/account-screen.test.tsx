import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen } from '@testing-library/react-native';

import { resetMockStores } from '../jest-setup';
import AccountScreen from '../src/app/(app)/account';
import { CONSENT_ACCEPTED } from '../src/lib/storage';
import { fakeAuth, renderWithProviders } from '../testing/helpers';

beforeEach(async () => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  resetMockStores();
  await AsyncStorage.clear();
});

test('account screen renders profile, privacy explainer and data actions', async () => {
  // Offline → consent query fails and the screen falls back to the local flag.
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
  await AsyncStorage.setItem(CONSENT_ACCEPTED, 'yes');

  await renderWithProviders(<AccountScreen />, fakeAuth());

  expect(await screen.findByText('patient@rehabcoach.dev')).toBeTruthy();
  expect(screen.getByText(/Video never leaves your phone/)).toBeTruthy();
  expect(await screen.findByText(/will sync when online/)).toBeTruthy();
  expect(screen.getByTestId('account-export-button')).toBeTruthy();
  expect(screen.getByTestId('account-delete-button')).toBeTruthy();
});
