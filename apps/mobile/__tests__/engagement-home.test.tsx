import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import PatientHome from '../src/app/(app)/home';
import * as client from '../src/lib/client';
import { ACTIVE_PLAN, SESSION, TEMPLATES, renderWithProviders } from '../testing/helpers';

// The engagement keys ship as *.engagement.json and are merged into the
// bundle by the app setup — register them here so tests see real strings.

function todayAt(hour: number): string {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
}

function todaySession(completed = true): client.SessionOut {
  return {
    ...SESSION,
    started_at: todayAt(8),
    ended_at: todayAt(8),
    completed,
  };
}

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
});

test('home shows the streak card with this-week adherence', async () => {
  // The plan item is 2×/day → today needs 2 completed sessions; the week
  // (Mon→today) schedules frequency × elapsed days.
  jest.spyOn(client, 'listSessions').mockResolvedValue([todaySession()]);

  await renderWithProviders(<PatientHome />);

  expect(await screen.findByTestId('streak-card')).toBeTruthy();
  expect(screen.getByText(/1 day in a row/)).toBeTruthy();
  expect(screen.getByText(/of \d+ sessions this week/)).toBeTruthy();
});

test('tapping the streak card navigates to progress', async () => {
  jest.spyOn(client, 'listSessions').mockResolvedValue([]);
  const user = userEvent.setup();

  await renderWithProviders(<PatientHome />);
  await user.press(await screen.findByTestId('streak-card'));

  expect(routerMock.push).toHaveBeenCalledWith('/progress');
});

test('all items done for today shows the celebratory empty state', async () => {
  // frequency_per_day = 2 → two completed sessions today finish the item.
  jest.spyOn(client, 'listSessions').mockResolvedValue([todaySession(), todaySession()]);

  await renderWithProviders(<PatientHome />);

  expect(await screen.findByTestId('done-for-day')).toBeTruthy();
  expect(screen.getByText('All done for today!')).toBeTruthy();
  // The plan-item list is replaced by the celebration.
  expect(screen.queryByText('Seated Knee Extension')).toBeNull();
});

test('partial completion still lists the plan items', async () => {
  jest.spyOn(client, 'listSessions').mockResolvedValue([todaySession()]);

  await renderWithProviders(<PatientHome />);

  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  expect(screen.queryByTestId('done-for-day')).toBeNull();
});

test('the history entry card navigates to /history', async () => {
  jest.spyOn(client, 'listSessions').mockResolvedValue([]);
  const user = userEvent.setup();

  await renderWithProviders(<PatientHome />);
  await user.press(await screen.findByTestId('home-history'));

  expect(routerMock.push).toHaveBeenCalledWith('/history');
});
