import { jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { AuthContext, type AuthValue } from '../src/context/AuthContext';
import '../src/i18n';
import type { MeOut, PlanOut, SessionOut, ExerciseTemplateOut } from '../src/lib/client';

/** A fake signed-in profile for the given role. */
export function fakeUser(role: string): MeOut {
  return {
    user: {
      id: '00000000-0000-0000-0000-000000000001',
      email: `${role}@rehabcoach.dev`,
      phone: null,
      role,
      preferred_language: 'en',
      created_at: '2025-01-01T00:00:00Z',
    },
    patient_profile:
      role === 'patient'
        ? { surgery_type: 'Total knee arthroplasty', surgery_date: '2025-01-05', notes: null }
        : null,
    clinician_profile: null,
  };
}

/** Auth context value — signed in as a patient unless overridden. */
export function fakeAuth(overrides: Partial<AuthValue> = {}): AuthValue {
  return {
    status: 'signedIn',
    user: fakeUser('patient'),
    signIn: jest.fn<AuthValue['signIn']>(),
    registerAccount: jest.fn<AuthValue['registerAccount']>(),
    signOut: jest.fn<AuthValue['signOut']>(() => Promise.resolve()),
    ...overrides,
  };
}

/** Render a screen inside the providers it expects (query client + auth). */
export function renderWithProviders(ui: ReactElement, auth: AuthValue = fakeAuth()) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
    },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>
    </QueryClientProvider>,
  );
}

// --- shared fixtures ---------------------------------------------------------

export const TEMPLATE_ID = '11111111-1111-1111-1111-111111111111';
export const PLAN_ITEM_ID = '22222222-2222-2222-2222-222222222222';
export const PATIENT_ID = '33333333-3333-3333-3333-333333333333';

export const TEMPLATES: ExerciseTemplateOut[] = [
  {
    id: TEMPLATE_ID,
    key: 'seated_knee_extension',
    version: 1,
    clinical_only: true,
    definition: { displayNameKey: 'exercise.seatedKneeExtension' },
  },
];

export const ACTIVE_PLAN: PlanOut = {
  id: '44444444-4444-4444-4444-444444444444',
  patient_id: PATIENT_ID,
  clinician_id: '55555555-5555-5555-5555-555555555555',
  start_date: '2025-01-01',
  end_date: '2025-01-28',
  status: 'active',
  created_at: '2025-01-01T00:00:00Z',
  items: [
    {
      id: PLAN_ITEM_ID,
      plan_id: '44444444-4444-4444-4444-444444444444',
      exercise_template_id: TEMPLATE_ID,
      side: 'right',
      sets: 3,
      reps: 10,
      hold_seconds: 3,
      frequency_per_day: 2,
      parameter_overrides: { targetAngleDeg: 160 },
    },
  ],
};

export const SESSION: SessionOut = {
  id: '66666666-6666-6666-6666-666666666666',
  patient_id: PATIENT_ID,
  plan_item_id: PLAN_ITEM_ID,
  started_at: '2025-01-10T08:00:00Z',
  ended_at: '2025-01-10T08:12:00Z',
  completed: true,
  summary: { completedReps: 8, targetReps: 10, peakAngleDeg: 158.4 },
  app_version: '0.1.0',
  model_variant: 'blazepose_lite',
  created_at: '2025-01-10T08:12:00Z',
  rep_results: [],
};
