import { expect, jest, test, beforeEach } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores, routerMock } from '../jest-setup';
import CaregiverHome from '../src/app/(app)/caregiver';
import * as client from '../src/lib/client';
import {
  ACTIVE_PLAN,
  PATIENT_ID,
  SESSION,
  TEMPLATES,
  fakeAuth,
  fakeUser,
  renderWithProviders,
} from '../testing/helpers';

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
});

function stubCaregiverApi() {
  jest.spyOn(client, 'listCareLinks').mockResolvedValue([
    {
      id: '88888888-8888-8888-8888-888888888888',
      patient_id: PATIENT_ID,
      linked_user_id: '99999999-9999-9999-9999-999999999999',
      relationship: 'spouse',
      role: 'caregiver',
      permissions: ['read'],
      granted_by: null,
      expires_at: null,
      revoked_at: null,
      created_at: '2025-01-01T00:00:00Z',
    },
  ]);
  const planSpy = jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listSessions').mockResolvedValue([SESSION]);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  return { planSpy };
}

test('caregiver view shows the linked patient plan read-only', async () => {
  const { planSpy } = stubCaregiverApi();
  const user = userEvent.setup();

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  // Plan items render — resolved through the linked patient_id.
  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  expect(planSpy).toHaveBeenCalledWith(PATIENT_ID);

  // Read-only: no start buttons, and tapping a card navigates nowhere.
  expect(screen.queryByText('Start exercise')).toBeNull();
  await user.press(screen.getByText('Seated Knee Extension'));
  expect(routerMock.push).not.toHaveBeenCalled();

  // Recent sessions are listed read-only too.
  expect(screen.getByText('Completed')).toBeTruthy();
  expect(screen.getByText('8/10 reps')).toBeTruthy();
});

test('caregiver with no linked patients sees the empty state', async () => {
  jest.spyOn(client, 'listCareLinks').mockResolvedValue([]);
  const planSpy = jest.spyOn(client, 'getActivePlan');

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  expect(await screen.findByText(/No linked patients yet/)).toBeTruthy();
  // Without a patient_id the plan endpoint is never hit (it would 422).
  expect(planSpy).not.toHaveBeenCalled();
});
