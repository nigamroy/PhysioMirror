import { expect, jest, test, beforeEach } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import LoginScreen from '../src/app/(auth)/login';
import { fakeAuth, fakeUser, renderWithProviders } from '../testing/helpers';

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
});

test('login screen renders email/password fields and submit', async () => {
  await renderWithProviders(<LoginScreen />, fakeAuth({ status: 'signedOut', user: null }));

  expect(await screen.findByTestId('login-email')).toBeTruthy();
  expect(screen.getByTestId('login-password')).toBeTruthy();
  expect(screen.getByTestId('login-submit')).toBeTruthy();
});

test('submit calls signIn and routes a patient to /home', async () => {
  const signIn = jest.fn(() => Promise.resolve(fakeUser('patient')));
  const user = userEvent.setup();

  await renderWithProviders(<LoginScreen />, fakeAuth({ status: 'signedOut', user: null, signIn }));

  await user.type(screen.getByTestId('login-email'), 'patient1@rehabcoach.dev');
  await user.type(screen.getByTestId('login-password'), 'Password123!');
  await user.press(screen.getByTestId('login-submit'));

  await waitFor(() =>
    expect(signIn).toHaveBeenCalledWith('patient1@rehabcoach.dev', 'Password123!'),
  );
  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/home'));
});

test('submit routes a caregiver to /caregiver', async () => {
  const signIn = jest.fn(() => Promise.resolve(fakeUser('caregiver')));
  const user = userEvent.setup();

  await renderWithProviders(<LoginScreen />, fakeAuth({ status: 'signedOut', user: null, signIn }));

  await user.type(screen.getByTestId('login-email'), 'caregiver@rehabcoach.dev');
  await user.type(screen.getByTestId('login-password'), 'Password123!');
  await user.press(screen.getByTestId('login-submit'));

  await waitFor(() => expect(routerMock.replace).toHaveBeenCalledWith('/caregiver'));
});

test('a failed login shows the error instead of navigating', async () => {
  const signIn = jest.fn(() => Promise.reject(new Error('Invalid credentials')));
  const user = userEvent.setup();

  await renderWithProviders(<LoginScreen />, fakeAuth({ status: 'signedOut', user: null, signIn }));

  await user.type(screen.getByTestId('login-email'), 'x@y.z');
  await user.type(screen.getByTestId('login-password'), 'wrong-password');
  await user.press(screen.getByTestId('login-submit'));

  expect(await screen.findByText('Sign-in failed. Check your details and try again.')).toBeTruthy();
  expect(routerMock.replace).not.toHaveBeenCalled();
});
