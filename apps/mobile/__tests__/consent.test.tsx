import AsyncStorage from '@react-native-async-storage/async-storage';
import { expect, jest, test, beforeEach } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import ConsentScreen from '../src/app/consent';
import * as client from '../src/lib/client';
import { CONSENT_ACCEPTED, CONSENT_PENDING_SYNC } from '../src/lib/storage';
import { fakeAuth, fakeUser, renderWithProviders } from '../testing/helpers';

beforeEach(async () => {
  jest.restoreAllMocks();
  resetMockStores();
  await AsyncStorage.clear();
});

test('consent screen renders disclaimer and data-collection copy', async () => {
  await renderWithProviders(<ConsentScreen />, fakeAuth({ status: 'signedOut', user: null }));

  expect(await screen.findByText('Before you start')).toBeTruthy();
  // Disclaimer appears in the intro copy and the persistent banner.
  expect(screen.getAllByText(/not a certified medical device/).length).toBeGreaterThan(0);
  expect(screen.getByText('What the app collects')).toBeTruthy();
  expect(screen.getByText(/No video or photos ever leave/)).toBeTruthy();
});

test('accept writes the local flag and routes to login when signed out', async () => {
  const consentSpy = jest.spyOn(client, 'createConsent');
  const user = userEvent.setup();

  await renderWithProviders(<ConsentScreen />, fakeAuth({ status: 'signedOut', user: null }));

  await user.press(await screen.findByTestId('consent-checkbox'));
  await user.press(screen.getByTestId('consent-accept'));

  expect(await AsyncStorage.getItem(CONSENT_ACCEPTED)).toBe('yes');
  // No session yet — the POST is queued via the pending flag instead.
  expect(await AsyncStorage.getItem(CONSENT_PENDING_SYNC)).toBe('yes');
  expect(consentSpy).not.toHaveBeenCalled();
  expect(routerMock.replace).toHaveBeenCalledWith('/login');
});

test('accept while signed in POSTs the consent record immediately', async () => {
  const consentSpy = jest.spyOn(client, 'createConsent').mockResolvedValue({
    id: '77777777-7777-7777-7777-777777777777',
    consent_type: 'research_prototype',
    granted: true,
    version: '1.0',
    timestamp: '2025-01-01T00:00:00Z',
  });
  const user = userEvent.setup();

  await renderWithProviders(<ConsentScreen />, fakeAuth({ user: fakeUser('patient') }));

  await user.press(await screen.findByTestId('consent-checkbox'));
  await user.press(screen.getByTestId('consent-accept'));

  expect(consentSpy).toHaveBeenCalledWith({
    consent_type: 'research_prototype',
    granted: true,
    version: '1.0',
  });
  // Pending flag cleared after a successful sync.
  expect(await AsyncStorage.getItem(CONSENT_PENDING_SYNC)).toBeNull();
  expect(routerMock.replace).toHaveBeenCalledWith('/home');
});
