import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, expect, test } from '@jest/globals';
import { render, screen, userEvent, waitFor } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import OnboardingScreen from '../src/app/onboarding';
import '../src/i18n';
import { hasSeenOnboarding, PREF_ONBOARDING_SEEN } from '../src/lib/onboarding';

beforeEach(async () => {
  resetMockStores();
  await AsyncStorage.clear();
});

test('shows the first slide with Skip and Next controls', async () => {
  await render(<OnboardingScreen />);
  expect(screen.getByText('Set up your space')).toBeTruthy();
  expect(screen.getByTestId('onboarding-skip')).toBeTruthy();
  expect(screen.getByTestId('onboarding-next')).toBeTruthy();
});

test('Skip marks onboarding seen and leaves the pager', async () => {
  const user = userEvent.setup();
  await render(<OnboardingScreen />);

  expect(await hasSeenOnboarding()).toBe(false);
  await user.press(screen.getByTestId('onboarding-skip'));

  await waitFor(() => expect(hasSeenOnboarding()).resolves.toBe(true));
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/home'));
});

test('Next advances pages and the last page offers Get started', async () => {
  const user = userEvent.setup();
  await render(<OnboardingScreen />);

  const next = () => screen.getByTestId('onboarding-next');
  await user.press(next());
  await user.press(next());
  await user.press(next());

  // Fourth (last) page — the primary action becomes 'Get started'.
  expect(screen.getByText('Get started')).toBeTruthy();

  await user.press(next());
  await waitFor(() => expect(hasSeenOnboarding()).resolves.toBe(true));
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/home'));
});

test('the seen flag persists under the documented pref key', async () => {
  const user = userEvent.setup();
  await render(<OnboardingScreen />);
  await user.press(screen.getByTestId('onboarding-skip'));

  await waitFor(async () => expect(await AsyncStorage.getItem(PREF_ONBOARDING_SEEN)).toBe('yes'));
});
