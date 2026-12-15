import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import AchievementsScreen from '../src/app/(app)/achievements';
import CameraSetupScreen from '../src/app/(app)/camera-setup';
import LibraryScreen from '../src/app/(app)/library';
import ExerciseDetailScreen from '../src/app/(app)/library/[templateId]';
import PatientHome from '../src/app/(app)/home';
import '../src/i18n';
import * as client from '../src/lib/client';
import { EXERCISE_IDS } from '../src/lib/exerciseInstructions';
import { ACTIVE_PLAN, SESSION, TEMPLATES, renderWithProviders } from '../testing/helpers';

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
});

/** The mocked expo-router module object — params are spied per test. */
const routerModule = jest.requireMock('expo-router') as {
  useLocalSearchParams: () => Record<string, unknown>;
};

// --- camera setup -------------------------------------------------------------

test('camera setup lists the checklist and reveals the ready hint when complete', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<CameraSetupScreen />);

  const items = ['distance', 'body', 'lighting', 'surface', 'battery'];
  expect(screen.getByText('Camera setup')).toBeTruthy();
  for (const item of items) {
    expect(screen.getByTestId(`setup-check-${item}`)).toBeTruthy();
  }

  for (const item of items) {
    await user.press(screen.getByTestId(`setup-check-${item}`));
  }
  expect(await screen.findByTestId('setup-ready')).toBeTruthy();
});

// --- library ------------------------------------------------------------------

test('library lists all exercises and opens the detail route', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<LibraryScreen />);

  for (const id of EXERCISE_IDS) {
    expect(screen.getByTestId(`library-item-${id}`)).toBeTruthy();
  }

  await user.press(screen.getByTestId('library-item-heel_slide'));
  expect(routerMock.push).toHaveBeenCalledWith({
    pathname: '/library/[templateId]',
    params: { templateId: 'heel_slide' },
  });
});

test('library search filters the list', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<LibraryScreen />);

  await user.type(screen.getByTestId('library-search'), 'squat');
  expect(screen.getByTestId('library-item-mini_squat')).toBeTruthy();
  expect(screen.queryByTestId('library-item-heel_slide')).toBeNull();

  await user.clear(screen.getByTestId('library-search'));
  await user.type(screen.getByTestId('library-search'), 'zzzz');
  expect(await screen.findByTestId('library-empty')).toBeTruthy();
});

test('library links to the camera-setup guide', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<LibraryScreen />);
  await user.press(screen.getByTestId('library-setup-link'));
  expect(routerMock.push).toHaveBeenCalledWith('/camera-setup');
});

// --- exercise detail ------------------------------------------------------------

test('detail renders hero, step cards and the replay link', async () => {
  jest.spyOn(routerModule, 'useLocalSearchParams').mockReturnValue({ templateId: 'heel_slide' });
  const user = userEvent.setup();
  await renderWithProviders(<ExerciseDetailScreen />);

  expect(await screen.findByTestId('detail-hero')).toBeTruthy();
  expect(screen.getByText('Heel Slide')).toBeTruthy();
  for (const step of [1, 2, 3, 4, 5]) {
    expect(screen.getByTestId(`detail-step-${step}`)).toBeTruthy();
  }

  await user.press(screen.getByTestId('detail-replay'));
  expect(routerMock.push).toHaveBeenCalledWith({
    pathname: '/exercise/[itemId]',
    params: {
      itemId: 'heel_slide',
      mode: 'replay',
      exerciseId: 'heel_slide',
      scenario: 'correct_reps',
      speed: '4',
    },
  });
});

test('detail shows a not-found state for unknown template ids', async () => {
  jest.spyOn(routerModule, 'useLocalSearchParams').mockReturnValue({ templateId: 'bicep_curl' });
  await renderWithProviders(<ExerciseDetailScreen />);
  expect(await screen.findByText('Exercise not found.')).toBeTruthy();
});

// --- achievements ---------------------------------------------------------------

test('achievements shows earned and locked badges from session history', async () => {
  jest.spyOn(client, 'listSessions').mockResolvedValue([SESSION]);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue([]);
  await renderWithProviders(<AchievementsScreen />);

  expect(await screen.findByTestId('achievements-grid')).toBeTruthy();
  // SESSION is one completed session → first_session earned, others locked.
  expect(screen.getByTestId('badge-first_session')).toBeTruthy();
  expect(screen.getByText('1 of 9 unlocked')).toBeTruthy();
  expect(screen.getAllByText('Locked').length).toBeGreaterThan(0);
});

test('achievements shows the empty state with no sessions', async () => {
  jest.spyOn(client, 'listSessions').mockResolvedValue([]);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue([]);
  await renderWithProviders(<AchievementsScreen />);
  expect(await screen.findByTestId('achievements-empty')).toBeTruthy();
});

// --- home entry points ------------------------------------------------------------

test('home shows the guide card plus library and achievements rows', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'listSessions').mockResolvedValue([SESSION]);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue([]);

  await renderWithProviders(<PatientHome />);

  expect(await screen.findByTestId('guide-card')).toBeTruthy();
  expect(screen.getByTestId('home-onboarding')).toBeTruthy();
  expect(screen.getByTestId('home-setup')).toBeTruthy();
  expect(screen.getByTestId('home-library')).toBeTruthy();
  expect(screen.getByTestId('home-achievements')).toBeTruthy();
});

test('home rows navigate to the guide routes', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'listSessions').mockResolvedValue([]);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue([]);
  const user = userEvent.setup();

  await renderWithProviders(<PatientHome />);
  await user.press(await screen.findByTestId('home-onboarding'));
  expect(routerMock.push).toHaveBeenCalledWith('/onboarding');
  await user.press(screen.getByTestId('home-setup'));
  expect(routerMock.push).toHaveBeenCalledWith('/camera-setup');
  await user.press(screen.getByTestId('home-library'));
  expect(routerMock.push).toHaveBeenCalledWith('/library');
  await user.press(screen.getByTestId('home-achievements'));
  expect(routerMock.push).toHaveBeenCalledWith('/achievements');
});
