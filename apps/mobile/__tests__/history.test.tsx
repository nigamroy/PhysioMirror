import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import HistoryScreen from '../src/app/(app)/history';
import SessionDetailScreen from '../src/app/(app)/history/[sessionId]';
import * as client from '../src/lib/client';
import { ACTIVE_PLAN, SESSION, TEMPLATES, renderWithProviders } from '../testing/helpers';

// The engagement keys ship as *.engagement.json and are merged into the
// bundle by the app setup — register them here so tests see real strings.

const SESSION_WITH_REPS: client.SessionOut = {
  ...SESSION,
  rep_results: [
    {
      id: 'r1',
      rep_index: 1,
      peak_angle: 150.2,
      valid: true,
      violations: [],
    },
    {
      id: 'r2',
      rep_index: 2,
      peak_angle: 158.4,
      valid: false,
      violations: ['SPEED_EXCEEDED'],
    },
  ],
  summary: {
    completedReps: 8,
    targetReps: 10,
    peakAngleDeg: 158.4,
    formViolationCounts: { SPEED_EXCEEDED: 2 },
  },
};

const PAIN_ENTRIES: client.PainEntryOut[] = [
  {
    id: 'p1',
    patient_id: SESSION.patient_id,
    session_id: SESSION.id,
    timing: 'before',
    score: 4,
    note: null,
    location: 'left_knee',
    created_at: '2025-01-10T07:55:00Z',
  },
  {
    id: 'p2',
    patient_id: SESSION.patient_id,
    session_id: SESSION.id,
    timing: 'after',
    score: 6,
    note: 'A bit sore',
    location: null,
    created_at: '2025-01-10T08:15:00Z',
  },
];

function mockApi(sessions: client.SessionOut[] = [SESSION_WITH_REPS]) {
  jest.spyOn(client, 'listSessions').mockResolvedValue(sessions);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue(PAIN_ENTRIES);
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
}

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
});

test('history lists sessions grouped by day with name, reps and pain', async () => {
  mockApi();
  await renderWithProviders(<HistoryScreen />);

  expect(await screen.findByText('Session history')).toBeTruthy();
  // findByText on the static title can return before the sessions query
  // resolves — wait for the row itself.
  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  expect(screen.getByText(/8\/10 reps/)).toBeTruthy();
  // The before-entry's recorded location tags along with the score pair.
  expect(screen.getByText('Pain 4 → 6 · Left knee')).toBeTruthy();
  expect(screen.getByText('Completed')).toBeTruthy();
});

test('empty history shows the illustration empty state', async () => {
  mockApi([]);
  await renderWithProviders(<HistoryScreen />);

  expect(
    await screen.findByText('No sessions yet — completed exercises will show up here.'),
  ).toBeTruthy();
});

test('tapping a session row navigates to its detail route', async () => {
  mockApi();
  const user = userEvent.setup();
  await renderWithProviders(<HistoryScreen />);

  await user.press(await screen.findByTestId(`history-row-${SESSION.id}`));
  expect(routerMock.push).toHaveBeenCalledWith(`/history/${SESSION.id}`);
});

test('session detail shows per-rep results, corrections and pain', async () => {
  mockApi();
  const expoRouter = jest.requireMock<typeof import('expo-router')>('expo-router');
  jest.spyOn(expoRouter, 'useLocalSearchParams').mockReturnValue({ sessionId: SESSION.id });

  await renderWithProviders(<SessionDetailScreen />);

  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  // Per-rep rows + peak angles.
  expect(screen.getByText('Rep 1')).toBeTruthy();
  expect(screen.getByText('Rep 2')).toBeTruthy();
  expect(screen.getByText('150°')).toBeTruthy();
  expect(screen.getByText('158°')).toBeTruthy();
  // ROM range + violation message (mapped from the engine code).
  expect(screen.getByText(/Range 150° – 158°/)).toBeTruthy();
  expect(screen.getByText(/Slow down — move with control/)).toBeTruthy();
  // Pain before → after.
  expect(screen.getByText('Pain 4 → 6')).toBeTruthy();
  // The before-entry's body location is shown, localized.
  expect(screen.getByText(/Left knee/)).toBeTruthy();
});

test('session detail share button sends a formatted plain-text summary', async () => {
  mockApi();
  const shareSpy = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: 'sharedAction' } as never);
  const expoRouter = jest.requireMock<typeof import('expo-router')>('expo-router');
  jest.spyOn(expoRouter, 'useLocalSearchParams').mockReturnValue({ sessionId: SESSION.id });
  const user = userEvent.setup();

  await renderWithProviders(<SessionDetailScreen />);
  await screen.findByText('Seated Knee Extension');

  await user.press(screen.getByTestId('share-summary'));

  await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
  const message = (shareSpy.mock.calls[0][0] as { message: string }).message;
  expect(message).toContain('Session summary');
  expect(message).toContain('Exercise: Seated Knee Extension');
  expect(message).toContain('Reps: 8 of 10');
  // 1 of 2 fixture reps was valid → 50%.
  expect(message).toContain('Quality: 50%');
  expect(message).toContain('Pain: 4 before · 6 after');
  expect(message).toContain('Duration: 12:00');
});

test('session detail shows not-found for an unknown id', async () => {
  mockApi();
  const expoRouter = jest.requireMock<typeof import('expo-router')>('expo-router');
  jest.spyOn(expoRouter, 'useLocalSearchParams').mockReturnValue({ sessionId: 'does-not-exist' });

  await renderWithProviders(<SessionDetailScreen />);

  expect(await screen.findByText('Session not found.')).toBeTruthy();
});
