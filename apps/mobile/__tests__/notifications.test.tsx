import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import NotificationsScreen from '../src/app/(app)/notifications';
import * as client from '../src/lib/client';
import type { NudgeOut } from '../src/lib/client';
import { renderWithProviders } from '../testing/helpers';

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
    body: 'How is the knee feeling today?',
    kind: 'check_in',
    author_name: 'Dr. Rao',
    read_at: '2025-01-09T10:05:00Z',
    created_at: '2025-01-09T10:00:00Z',
  },
  {
    id: 'n3',
    body: 'Keep the knee straight on the lift.',
    kind: 'form_tip',
    author_name: 'Dr. Rao',
    read_at: null,
    created_at: '2025-01-08T09:00:00Z',
  },
];

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
});

test('lists nudges with kind labels and unread markers', async () => {
  jest.spyOn(client, 'listNudges').mockResolvedValue(NUDGES);
  await renderWithProviders(<NotificationsScreen />);

  expect(await screen.findByText('Great work this week!')).toBeTruthy();
  expect(screen.getByText('How is the knee feeling today?')).toBeTruthy();
  // Kind labels (localized) + author attribution.
  expect(screen.getByText('Encouragement')).toBeTruthy();
  expect(screen.getByText('Check-in')).toBeTruthy();
  expect(screen.getByText('Form tip')).toBeTruthy();
  expect(screen.getAllByText(/Dr\. Rao/)).toHaveLength(3);
  // Unread dots on the two unread nudges only.
  expect(screen.getByTestId('nudge-unread-n1')).toBeTruthy();
  expect(screen.getByTestId('nudge-unread-n3')).toBeTruthy();
  expect(screen.queryByTestId('nudge-unread-n2')).toBeNull();
});

test('empty inbox shows the empty state', async () => {
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
  await renderWithProviders(<NotificationsScreen />);

  expect(await screen.findByText(/No messages yet/)).toBeTruthy();
});

test('tapping an unread nudge marks it read; read nudges are not re-posted', async () => {
  jest.spyOn(client, 'listNudges').mockResolvedValue(NUDGES);
  const markRead = jest
    .spyOn(client, 'markNudgeRead')
    .mockResolvedValue({ ...NUDGES[0], read_at: '2025-01-10T09:30:00Z' });
  const user = userEvent.setup();
  await renderWithProviders(<NotificationsScreen />);

  await user.press(await screen.findByTestId('nudge-n1'));
  await waitFor(() => expect(markRead).toHaveBeenCalledWith('n1'));

  // Already-read nudge — opening it must not re-fire the mutation.
  markRead.mockClear();
  await user.press(screen.getByTestId('nudge-n2'));
  expect(markRead).not.toHaveBeenCalled();
});

test('back button navigates away', async () => {
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
  const user = userEvent.setup();
  await renderWithProviders(<NotificationsScreen />);

  await user.press(await screen.findByTestId('nudges-back'));
  expect(routerMock.back).toHaveBeenCalled();
});
