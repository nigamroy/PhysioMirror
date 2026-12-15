/**
 * Shared test helpers: a fake authenticated clinician context and a
 * renderWithAuth wrapper so page/component tests don't need a real login.
 */
import { render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { vi } from 'vitest';

import { AuthContext, type AuthContextValue } from '@/components/auth-provider';
import type { ExerciseTemplateOut, MeOut } from '@/lib/types';

export const CLINICIAN_ME: MeOut = {
  user: {
    id: '00000000-0000-0000-0000-000000000001',
    email: 'clinician@rehabcoach.dev',
    phone: null,
    role: 'clinician',
    preferred_language: 'en',
    created_at: '2025-01-01T00:00:00Z',
  },
  patient_profile: null,
  clinician_profile: {
    registration_number: 'PT-2024-0042',
    specialty: 'Orthopedic rehabilitation',
    organization: 'PhysioMirror Clinic',
  },
};

export function fakeAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    me: CLINICIAN_ME,
    accessToken: 'test-access-token',
    loading: false,
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

export function renderWithAuth(ui: ReactElement, auth: AuthContextValue = fakeAuthValue()) {
  return render(<AuthContext.Provider value={auth}>{ui}</AuthContext.Provider>);
}

/** Two exercise templates shaped like the seed data. */
export const TEMPLATE_A: ExerciseTemplateOut = {
  id: '11111111-1111-1111-1111-111111111111',
  key: 'seated_knee_extension',
  version: 1,
  clinical_only: true,
  definition: {
    id: 'seated_knee_extension',
    displayNameKey: 'exercise.seatedKneeExtension',
    rules: {
      minAngleDeg: 90,
      targetAngleDeg: 165,
      toleranceDeg: 10,
      holdMs: 3000,
      maxSpeedDegPerSec: 120,
    },
  },
};

export const TEMPLATE_B: ExerciseTemplateOut = {
  id: '22222222-2222-2222-2222-222222222222',
  key: 'heel_slide',
  version: 1,
  clinical_only: true,
  definition: {
    id: 'heel_slide',
    displayNameKey: 'exercise.heelSlide',
    rules: { minAngleDeg: 90, targetAngleDeg: 110, toleranceDeg: 10 },
  },
};

export function withAuth(node: ReactNode, auth: AuthContextValue = fakeAuthValue()) {
  return <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>;
}
