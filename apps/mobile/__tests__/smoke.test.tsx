import { expect, test } from '@jest/globals';
import { screen } from '@testing-library/react-native';

import IndexGate from '../src/app';
import { fakeAuth, renderWithProviders } from '../testing/helpers';

// RNTL v14: render and queries are async — always await them.
test('app gate shows the splash with the medical disclaimer', async () => {
  await renderWithProviders(<IndexGate />, fakeAuth({ status: 'restoring', user: null }));

  expect(await screen.findByText('PhysioMirror')).toBeTruthy();
  expect(await screen.findByText(/not a certified medical device/)).toBeTruthy();
});
