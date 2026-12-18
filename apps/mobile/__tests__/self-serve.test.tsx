import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import CaregiverHome from '../src/app/(app)/caregiver';
import PatientHome from '../src/app/(app)/home';
import LibraryScreen from '../src/app/(app)/library';
import ExerciseDetailScreen from '../src/app/(app)/library/[templateId]';
import RegisterScreen from '../src/app/(auth)/register';
import type { AuthValue } from '../src/context/AuthContext';
import * as client from '../src/lib/client';
import { EXERCISE_IDS } from '../src/lib/exerciseInstructions';
import {
  addExerciseToSelfPlan,
  isWellnessDefinition,
  isWellnessExerciseId,
  SELF_PLAN_DEFAULTS,
  WELLNESS_EXERCISE_IDS,
  wellnessTemplates,
} from '../src/lib/selfPlan';
import {
  ACTIVE_PLAN,
  PATIENT_ID,
  TEMPLATE_ID,
  TEMPLATES,
  fakeAuth,
  fakeUser,
  renderWithProviders,
} from '../testing/helpers';
import type { ExerciseTemplateOut, PlanOut } from '../src/lib/client';

const HEEL_SLIDE_TEMPLATE: ExerciseTemplateOut = {
  id: '77777777-7777-7777-7777-777777777777',
  key: 'heel_slide',
  version: 1,
  clinical_only: false,
  definition: { displayNameKey: 'exercise.heelSlide' },
};

/** Wellness template — blob flagged `clinicalOnly: false` like the server sends. */
const QUAD_SETS_TEMPLATE: ExerciseTemplateOut = {
  id: '88888888-8888-8888-8888-888888888888',
  key: 'quad_sets',
  version: 1,
  clinical_only: false,
  definition: { displayNameKey: 'exercise.quad_sets', clinicalOnly: false },
};

/** Same key but a clinical blob — the defensive filter must still drop it. */
const UNFLAGGED_QUAD_SETS_TEMPLATE: ExerciseTemplateOut = {
  ...QUAD_SETS_TEMPLATE,
  definition: { displayNameKey: 'exercise.quad_sets' },
};

const WELLNESS_PLAN: PlanOut = {
  ...ACTIVE_PLAN,
  items: [
    {
      ...ACTIVE_PLAN.items[0]!,
      exercise_template_id: QUAD_SETS_TEMPLATE.id,
    },
  ],
};

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  jest.spyOn(client, 'listNudges').mockResolvedValue([]);
});

/** The mocked expo-router module object — params are spied per test. */
const routerModule = jest.requireMock('expo-router') as {
  useLocalSearchParams: () => Record<string, unknown>;
};

// --- addExerciseToSelfPlan (unit) --------------------------------------------

describe('addExerciseToSelfPlan', () => {
  test('creates a self-authored active plan when none exists', async () => {
    const createSpy = jest.spyOn(client, 'createPlan').mockResolvedValue(ACTIVE_PLAN);
    const updateSpy = jest.spyOn(client, 'updatePlan');

    await addExerciseToSelfPlan({
      patientId: PATIENT_ID,
      plan: null,
      exerciseTemplateId: TEMPLATE_ID,
      today: '2025-02-01',
    });

    expect(createSpy).toHaveBeenCalledWith({
      patient_id: PATIENT_ID,
      start_date: '2025-02-01',
      status: 'active',
      items: [{ exercise_template_id: TEMPLATE_ID, ...SELF_PLAN_DEFAULTS }],
    });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  test('appends a plan item via the update endpoint when a plan exists', async () => {
    jest.spyOn(client, 'createPlan');
    const updateSpy = jest.spyOn(client, 'updatePlan').mockResolvedValue(ACTIVE_PLAN);

    await addExerciseToSelfPlan({
      patientId: PATIENT_ID,
      plan: ACTIVE_PLAN,
      exerciseTemplateId: HEEL_SLIDE_TEMPLATE.id,
    });

    expect(updateSpy).toHaveBeenCalledWith(ACTIVE_PLAN.id, {
      items: [
        {
          exercise_template_id: TEMPLATE_ID,
          side: 'right',
          sets: 3,
          reps: 10,
          hold_seconds: 3,
          frequency_per_day: 2,
          parameter_overrides: { targetAngleDeg: 160 },
        },
        { exercise_template_id: HEEL_SLIDE_TEMPLATE.id, ...SELF_PLAN_DEFAULTS },
      ],
    });
    expect(client.createPlan).not.toHaveBeenCalled();
  });
});

// --- registration ------------------------------------------------------------

test('registration offers the personal-wellness role and submits self_user', async () => {
  const registerAccount = jest.fn<AuthValue['registerAccount']>(() =>
    Promise.resolve(fakeUser('self_user')),
  );
  const user = userEvent.setup();

  await renderWithProviders(<RegisterScreen />, fakeAuth({ registerAccount }));

  await user.type(screen.getByTestId('register-email'), 'well@example.com');
  await user.type(screen.getByTestId('register-password'), 'Password123!');
  await user.press(screen.getByTestId('register-role-self_user'));
  await user.press(screen.getByTestId('register-submit'));

  expect(registerAccount).toHaveBeenCalledWith({
    email: 'well@example.com',
    password: 'Password123!',
    role: 'self_user',
    preferred_language: 'en',
  });
  expect(routerMock.replace).toHaveBeenCalledWith('/home');
});

// --- wellness catalog gate (D6) ----------------------------------------------

describe('wellness catalog filter', () => {
  test('isWellnessDefinition fails closed unless clinicalOnly is false', () => {
    expect(isWellnessDefinition({ clinicalOnly: false })).toBe(true);
    expect(isWellnessDefinition({ clinicalOnly: true })).toBe(false);
    // Absent flag defaults to clinical — an unflagged blob stays hidden.
    expect(isWellnessDefinition({ displayNameKey: 'exercise.quad_sets' })).toBe(false);
    expect(isWellnessDefinition(null)).toBe(false);
    expect(isWellnessDefinition('quad_sets')).toBe(false);
    expect(isWellnessDefinition({ clinicalOnly: 'false' })).toBe(false);
  });

  test('wellnessTemplates drops clinical blobs from the template list', () => {
    const filtered = wellnessTemplates([...TEMPLATES, QUAD_SETS_TEMPLATE]);
    expect(filtered).toEqual([QUAD_SETS_TEMPLATE]);
  });

  test('the bundled catalog exposes exactly the wellness-safe ids', () => {
    expect([...WELLNESS_EXERCISE_IDS].sort()).toEqual([
      'ankle_pumps',
      'calf_raise',
      'glute_sets',
      'quad_sets',
    ]);
    expect(isWellnessExerciseId('quad_sets')).toBe(true);
    expect(isWellnessExerciseId('calf_raise')).toBe(true);
    expect(isWellnessExerciseId('seated_knee_extension')).toBe(false);
    expect(isWellnessExerciseId('heel_slide')).toBe(false);
    expect(isWellnessExerciseId('bicep_curl')).toBe(false);
    expect(isWellnessExerciseId(undefined)).toBe(false);
  });
});

// --- library list filtering ---------------------------------------------------

test('self_user library shows only wellness exercises with the disclaimer', async () => {
  await renderWithProviders(<LibraryScreen />, fakeAuth({ user: fakeUser('self_user') }));

  expect(await screen.findByTestId('library-wellness-disclaimer')).toBeTruthy();
  expect(
    screen.getByText('General wellness exercises — not a rehabilitation program'),
  ).toBeTruthy();
  for (const id of WELLNESS_EXERCISE_IDS) {
    expect(screen.getByTestId(`library-item-${id}`)).toBeTruthy();
  }
  for (const id of ['heel_slide', 'mini_squat', 'seated_knee_extension', 'straight_leg_raise']) {
    expect(screen.queryByTestId(`library-item-${id}`)).toBeNull();
  }
});

test('self_user library search still works within the wellness subset', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<LibraryScreen />, fakeAuth({ user: fakeUser('self_user') }));

  await user.type(screen.getByTestId('library-search'), 'ankle');
  expect(await screen.findByTestId('library-item-ankle_pumps')).toBeTruthy();
  expect(screen.queryByTestId('library-item-quad_sets')).toBeNull();

  // A clinical exercise name can never surface, even via search.
  await user.clear(screen.getByTestId('library-search'));
  await user.type(screen.getByTestId('library-search'), 'heel');
  expect(await screen.findByTestId('library-empty')).toBeTruthy();
});

test('self_user taps a wellness exercise into its detail route', async () => {
  const user = userEvent.setup();
  await renderWithProviders(<LibraryScreen />, fakeAuth({ user: fakeUser('self_user') }));

  await user.press(await screen.findByTestId('library-item-quad_sets'));
  expect(routerMock.push).toHaveBeenCalledWith({
    pathname: '/library/[templateId]',
    params: { templateId: 'quad_sets' },
  });
});

test('patient library shows all exercises, no disclaimer', async () => {
  await renderWithProviders(<LibraryScreen />);

  for (const id of EXERCISE_IDS) {
    expect(screen.getByTestId(`library-item-${id}`)).toBeTruthy();
  }
  expect(screen.queryByTestId('library-wellness-disclaimer')).toBeNull();
});

// --- library add-to-plan ------------------------------------------------------

function stubDetailApis(plan: PlanOut | null, templates: ExerciseTemplateOut[] = TEMPLATES) {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(plan);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(templates);
}

test('self_user can add a wellness exercise to their plan (creates plan when none)', async () => {
  jest.spyOn(routerModule, 'useLocalSearchParams').mockReturnValue({ templateId: 'quad_sets' });
  // Mount: no plan; after the add the screen refetches and the plan exists.
  jest.spyOn(client, 'getActivePlan').mockResolvedValueOnce(null).mockResolvedValue(WELLNESS_PLAN);
  jest.spyOn(client, 'listTemplates').mockResolvedValue([QUAD_SETS_TEMPLATE]);
  const createSpy = jest.spyOn(client, 'createPlan').mockResolvedValue(WELLNESS_PLAN);
  const user = userEvent.setup();

  await renderWithProviders(<ExerciseDetailScreen />, fakeAuth({ user: fakeUser('self_user') }));

  const button = await screen.findByTestId('detail-add-to-plan');
  // The button stays disabled until the templates query resolves the
  // template id the plan API needs.
  await waitFor(() => expect(button.props.accessibilityState?.disabled).toBe(false));
  await user.press(button);

  expect(createSpy).toHaveBeenCalledTimes(1);
  // After the add, the card reports the exercise is already planned.
  expect(await screen.findByText('Already in your plan')).toBeTruthy();
});

test('self_user sees "Already in your plan" for a planned wellness template', async () => {
  jest.spyOn(routerModule, 'useLocalSearchParams').mockReturnValue({ templateId: 'quad_sets' });
  stubDetailApis(WELLNESS_PLAN, [QUAD_SETS_TEMPLATE]);

  await renderWithProviders(<ExerciseDetailScreen />, fakeAuth({ user: fakeUser('self_user') }));

  expect(await screen.findByText('Already in your plan')).toBeTruthy();
});

test('self_user cannot open a clinical exercise detail — it renders not-found', async () => {
  jest
    .spyOn(routerModule, 'useLocalSearchParams')
    .mockReturnValue({ templateId: 'seated_knee_extension' });
  stubDetailApis(ACTIVE_PLAN);

  await renderWithProviders(<ExerciseDetailScreen />, fakeAuth({ user: fakeUser('self_user') }));

  expect(await screen.findByText('Exercise not found.')).toBeTruthy();
  expect(screen.queryByTestId('detail-add-to-plan')).toBeNull();
});

test('a clinical-flagged blob never yields an add-to-plan button for self_user', async () => {
  // Defensive local check: even if the server returned a wellness-keyed
  // template without `clinicalOnly: false`, the button stays disabled.
  jest.spyOn(routerModule, 'useLocalSearchParams').mockReturnValue({ templateId: 'quad_sets' });
  stubDetailApis(null, [UNFLAGGED_QUAD_SETS_TEMPLATE]);

  await renderWithProviders(<ExerciseDetailScreen />, fakeAuth({ user: fakeUser('self_user') }));

  const button = await screen.findByTestId('detail-add-to-plan');
  await waitFor(() => expect(button.props.accessibilityState?.disabled).toBe(true));
});

test('patients never see the add-to-plan action', async () => {
  jest
    .spyOn(routerModule, 'useLocalSearchParams')
    .mockReturnValue({ templateId: 'seated_knee_extension' });
  stubDetailApis(ACTIVE_PLAN);

  await renderWithProviders(<ExerciseDetailScreen />, fakeAuth({ user: fakeUser('patient') }));

  expect(await screen.findByTestId('detail-hero')).toBeTruthy();
  expect(screen.queryByTestId('detail-add-to-plan')).toBeNull();
  expect(screen.queryByText('Add to my plan')).toBeNull();
});

// --- role gating ---------------------------------------------------------------

test('self_user never sees the caregiver surface — redirected to /home', async () => {
  jest.spyOn(client, 'listCareLinks').mockResolvedValue([]);
  jest.spyOn(client, 'listDosageRequests').mockResolvedValue([]);

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('self_user') }));

  expect(routerMock.replace).toHaveBeenCalledWith('/home');
  expect(screen.queryByText('Caregiver view')).toBeNull();
  expect(screen.queryByText('Request change')).toBeNull();
});

test('self_user home shows the self-serve empty-plan copy', async () => {
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(null);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  jest.spyOn(client, 'listSessions').mockResolvedValue([]);
  jest.spyOn(client, 'listPainEntries').mockResolvedValue([]);

  await renderWithProviders(<PatientHome />, fakeAuth({ user: fakeUser('self_user') }));

  expect(await screen.findByText(/add exercises from the library/)).toBeTruthy();
});

test('registration tells the user the password minimum instead of a silently disabled button', async () => {
  await renderWithProviders(<RegisterScreen />, fakeAuth({}));

  expect(screen.getByText('At least 8 characters')).toBeTruthy();
  expect(screen.getByTestId('register-submit')).toBeDisabled();
});
