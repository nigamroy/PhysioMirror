import { beforeEach, expect, jest, test } from '@jest/globals';
import { render, screen, userEvent } from '@testing-library/react-native';
import { Text } from 'react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import { ErrorBoundary } from '../src/components/ErrorBoundary';

// React logs caught render errors via console.error — silence it so the
// suite output stays readable, but keep a spy to assert the logging.
let errorSpy: jest.SpiedFunction<typeof console.error>;

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
});

function Bomb(): never {
  throw new Error('boom');
}

test('a throwing child renders the friendly fallback', async () => {
  await render(
    <ErrorBoundary>
      <Bomb />
    </ErrorBoundary>,
  );

  expect(await screen.findByTestId('error-boundary-fallback')).toBeTruthy();
  expect(await screen.findByText('Something went wrong')).toBeTruthy();
  expect(await screen.findByText('Try again')).toBeTruthy();
  expect(await screen.findByText('Go home')).toBeTruthy();
  // The error is logged, not swallowed.
  expect(errorSpy).toHaveBeenCalled();
});

test('try again resets the boundary so children render again', async () => {
  let shouldThrow = true;
  function MaybeBomb() {
    if (shouldThrow) throw new Error('boom');
    return <Text>all good</Text>;
  }
  const user = userEvent.setup();

  await render(
    <ErrorBoundary>
      <MaybeBomb />
    </ErrorBoundary>,
  );
  expect(await screen.findByTestId('error-boundary-fallback')).toBeTruthy();

  shouldThrow = false;
  await user.press(screen.getByTestId('error-boundary-retry'));
  expect(await screen.findByText('all good')).toBeTruthy();
});

test('go home resets and routes to the index gate', async () => {
  const user = userEvent.setup();
  await render(
    <ErrorBoundary>
      <Bomb />
    </ErrorBoundary>,
  );

  await user.press(await screen.findByTestId('error-boundary-home'));
  expect(routerMock.replace).toHaveBeenCalledWith('/');
});
