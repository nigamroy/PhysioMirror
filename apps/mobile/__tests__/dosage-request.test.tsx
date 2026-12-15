import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent } from '@testing-library/react-native';

import { resetMockStores } from '../jest-setup';
import CaregiverHome from '../src/app/(app)/caregiver';
import { ApiError, type DosageRequestOut } from '../src/lib/client';
import * as client from '../src/lib/client';
import { __resetDbForTests } from '../src/lib/db';
import { resetFakeDb } from '../testing/fakeDb';
import {
  ACTIVE_PLAN,
  PATIENT_ID,
  PLAN_ITEM_ID,
  SESSION,
  TEMPLATES,
  fakeAuth,
  fakeUser,
  renderWithProviders,
} from '../testing/helpers';

const DOSAGE_REQUESTS: DosageRequestOut[] = [
  {
    id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    patient_id: PATIENT_ID,
    plan_item_id: PLAN_ITEM_ID,
    requested_by: '99999999-9999-9999-9999-999999999999',
    field_changes: { reps: 12 },
    note: 'Patient wants more reps',
    status: 'pending',
    resolved_by: null,
    resolved_at: null,
    created_at: '2025-01-12T09:00:00Z',
  },
  {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    patient_id: PATIENT_ID,
    plan_item_id: PLAN_ITEM_ID,
    requested_by: '99999999-9999-9999-9999-999999999999',
    field_changes: { sets: 4 },
    note: null,
    status: 'approved',
    resolved_by: '55555555-5555-5555-5555-555555555555',
    resolved_at: '2025-01-13T09:00:00Z',
    created_at: '2025-01-11T09:00:00Z',
  },
  {
    id: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
    patient_id: PATIENT_ID,
    plan_item_id: PLAN_ITEM_ID,
    requested_by: '99999999-9999-9999-9999-999999999999',
    field_changes: { frequency_per_day: 3 },
    note: null,
    status: 'rejected',
    resolved_by: '55555555-5555-5555-5555-555555555555',
    resolved_at: '2025-01-10T09:00:00Z',
    created_at: '2025-01-09T09:00:00Z',
  },
];

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  resetFakeDb();
  __resetDbForTests();
});

function stubCaregiverApi(requests: DosageRequestOut[] = []) {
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
  jest.spyOn(client, 'getActivePlan').mockResolvedValue(ACTIVE_PLAN);
  jest.spyOn(client, 'listSessions').mockResolvedValue([SESSION]);
  jest.spyOn(client, 'listTemplates').mockResolvedValue(TEMPLATES);
  const requestsSpy = jest.spyOn(client, 'listDosageRequests').mockResolvedValue(requests);
  return { requestsSpy };
}

test('caregiver files a dose-change request through the outbox', async () => {
  const { requestsSpy } = stubCaregiverApi();
  const sendSpy = jest.spyOn(client, 'createDosageRequest').mockResolvedValue(DOSAGE_REQUESTS[0]);
  const user = userEvent.setup();

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  // The request-change affordance only renders once the linked patient and
  // plan have resolved; by then the request list is patient-scoped too.
  const requestButton = await screen.findByTestId(`dosage-request-${PLAN_ITEM_ID}`);
  expect(requestsSpy).toHaveBeenCalledWith(PATIENT_ID);

  await user.press(requestButton);
  expect(await screen.findByTestId('dosage-request-form')).toBeTruthy();
  // Nothing changed yet → hint + disabled submit.
  expect(screen.getByText(/Change at least one value/)).toBeTruthy();

  await user.clear(screen.getByTestId('dosage-reps'));
  await user.type(screen.getByTestId('dosage-reps'), '12');
  await user.press(screen.getByTestId('dosage-submit'));

  expect(sendSpy).toHaveBeenCalledWith(
    PATIENT_ID,
    expect.objectContaining({
      plan_item_id: PLAN_ITEM_ID,
      field_changes: { reps: 12 },
      note: null,
      client_request_id: expect.stringMatching(/^crid_/) as unknown as string,
    }),
  );
  expect(await screen.findByText('Request sent to the clinician.')).toBeTruthy();
});

test('an offline submit stays queued in the outbox', async () => {
  stubCaregiverApi();
  const sendSpy = jest
    .spyOn(client, 'createDosageRequest')
    .mockRejectedValue(new ApiError(0, 'Network request failed'));
  const user = userEvent.setup();

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  await user.press(await screen.findByTestId(`dosage-request-${PLAN_ITEM_ID}`));
  await user.clear(screen.getByTestId('dosage-sets'));
  await user.type(screen.getByTestId('dosage-sets'), '4');
  await user.press(screen.getByTestId('dosage-submit'));

  expect(sendSpy).toHaveBeenCalled();
  expect(await screen.findByText(/Saved on this phone/)).toBeTruthy();
});

test('request list shows status badges (pending/approved/rejected)', async () => {
  stubCaregiverApi(DOSAGE_REQUESTS);

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  expect(await screen.findByText('Pending')).toBeTruthy();
  expect(screen.getByText('Approved')).toBeTruthy();
  expect(screen.getByText('Rejected')).toBeTruthy();
  // Requested fields render as label + value.
  expect(screen.getByText(/Reps 12/)).toBeTruthy();
});

test('request list shows the empty state', async () => {
  stubCaregiverApi([]);

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  expect(await screen.findByText('No requests yet.')).toBeTruthy();
});

test('caregivers still cannot edit the plan — no start/edit actions on items', async () => {
  stubCaregiverApi();

  await renderWithProviders(<CaregiverHome />, fakeAuth({ user: fakeUser('caregiver') }));

  expect(await screen.findByText('Seated Knee Extension')).toBeTruthy();
  expect(screen.queryByText('Start exercise')).toBeNull();
  // Only the request-change affordance exists — the card itself navigates nowhere.
  expect(screen.getByTestId(`dosage-request-${PLAN_ITEM_ID}`)).toBeTruthy();
});
