import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import ProgressScreen from '../src/app/(app)/progress';
import * as client from '../src/lib/client';
import { __resetDbForTests } from '../src/lib/db';
import { ACTIVE_PLAN, SESSION, fakeAuth, fakeUser, renderWithProviders } from '../testing/helpers';
import { resetFakeDb } from '../testing/fakeDb';
import { resetMockStores } from '../jest-setup';

const ADHERENCE: client.AdherenceOut = {
  patient_id: '33333333-3333-3333-3333-333333333333',
  from_date: '2025-01-06',
  to_date: '2025-01-10',
  planned_sessions: 10,
  completed_sessions: 8,
  adherence_pct: 80,
};

function mockAnalytics() {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'getAdherence').mockResolvedValue(ADHERENCE);
  jest.spyOn(client, 'listSessions').mockResolvedValue([SESSION]);
  jest.spyOn(client, 'getRomTrend').mockResolvedValue([
    {
      session_id: SESSION.id,
      recorded_at: '2025-01-10T08:00:00Z',
      max_peak_angle: 158.4,
    },
  ]);
  jest.spyOn(client, 'getPainTrend').mockResolvedValue([
    {
      recorded_at: '2025-01-10T08:00:00Z',
      session_id: null,
      timing: 'before',
      score: 4,
    },
  ]);
}

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  resetFakeDb();
  __resetDbForTests();
});

test('progress screen shows this-week adherence and recent sessions', async () => {
  mockAnalytics();
  await renderWithProviders(<ProgressScreen />);

  expect(await screen.findByText(/8 of 10 planned sessions/)).toBeTruthy();
  expect(screen.getByText('80% adherence')).toBeTruthy();
  // Recent session row from GET /sessions.
  expect(screen.getByText(/8\/10 reps/)).toBeTruthy();
});

test('ad-hoc pain entry enqueues a pain record', async () => {
  mockAnalytics();
  const painSpy = jest
    .spyOn(client, 'createPainEntry')
    .mockResolvedValue({} as client.PainEntryOut);
  const user = userEvent.setup();

  await renderWithProviders(<ProgressScreen />);

  await user.press(await screen.findByTestId('log-pain'));
  await user.press(screen.getByTestId('pain-score-5'));
  await user.press(screen.getByTestId('pain-submit'));

  expect(painSpy).toHaveBeenCalledWith(
    expect.objectContaining({
      timing: 'adhoc',
      score: 5,
      session_id: null,
    }),
  );
  expect(await screen.findByText('Pain score saved.')).toBeTruthy();
});

test('caregiver role gets the read-only view without the pain logger', async () => {
  mockAnalytics();
  jest.spyOn(client, 'listCareLinks').mockResolvedValue([]);

  await renderWithProviders(<ProgressScreen />, fakeAuth({ user: fakeUser('caregiver') }));

  expect(await screen.findByText(/8 of 10 planned sessions/)).toBeTruthy();
  expect(screen.queryByTestId('log-pain')).toBeNull();
});
