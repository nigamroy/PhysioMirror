import { expect, jest, test, beforeEach } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import PatientHome from '../src/app/(app)/home';
import * as client from '../src/lib/client';
import type { NudgeOut } from '../src/lib/client';
import { ACTIVE_PLAN, PLAN_ITEM_ID, TEMPLATES, renderWithProviders } from '../testing/helpers';

const NUDGES: NudgeOut[] = [
  {
    id: 'n1',
    body: 'Great work this week!',
    kind: 'encouragement',
    author_name: 'Dr. Rao',
    read_at: null,
    created_at: '2025-01-10T09:00:00Z',
  },
  {
    id: 'n2',
    body: 'How is the knee today?',
    kind: 'check_in',
    author_name: 'Dr. Rao',
    read_at: null,
    created_at: '2025-01-09T09:00:00Z',
  },
];

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
});

test('patient home lists plan items from the active plan', async () => {
  const planSpy = jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);

  await renderWithProviders(<PatientHome />);

  // Name resolved through the template's displayNameKey → i18n.
  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  expect(screen.getByText(/3 sets × 10 reps/)).toBeTruthy();
  expect(screen.getByText('Right')).toBeTruthy();
  expect(planSpy).toHaveBeenCalledWith(undefined);
});

test('tapping a plan item navigates to its detail screen', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  const user = userEvent.setup();

  await renderWithProviders(<PatientHome />);

  await user.press(await screen.findByText('Seated Knee Extension'));
  expect(routerMock.push).toHaveBeenCalledWith(`/plan/${PLAN_ITEM_ID}`);
});

test('the header bell shows an unread badge and opens the inbox', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'listNudges').mockResolvedValue(NUDGES);
  const user = userEvent.setup();

  await renderWithProviders(<PatientHome />);

  // Both fixture nudges are unread → badge shows the count.
  const badge = await screen.findByTestId('nudge-badge');
  expect(badge).toBeTruthy();
  expect(screen.getByText('2')).toBeTruthy();

  await user.press(screen.getByTestId('home-nudges'));
  expect(routerMock.push).toHaveBeenCalledWith('/notifications');
});

test('no unread nudges → no badge', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);

  await renderWithProviders(<PatientHome />);
  await screen.findByText('Seated Knee Extension');

  expect(screen.getByTestId('home-nudges')).toBeTruthy();
  expect(screen.queryByTestId('nudge-badge')).toBeNull();
});

test('a 404 plan shows the empty state', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(null);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);

  await renderWithProviders(<PatientHome />);

  expect(await screen.findByText(/No active plan yet/)).toBeTruthy();
});
