import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError, api } from '@/lib/client';
import { describeFieldChanges, requesterLabel, sortDigestPatients } from '@/lib/digest';
import type { ClinicianDigestPatient, DosageRequestOut, PatientOut, PlanOut } from '@/lib/types';
import { renderWithAuth, TEMPLATE_A } from '@/test/helpers';

import { formatRelativeTime } from '@/lib/format';

import DigestPage from '../(authed)/digest/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/digest',
  useParams: () => ({}),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      getClinicianDigest: vi.fn(),
      listDosageRequests: vi.fn(),
      listPatientDosageRequests: vi.fn(),
      resolveDosageRequest: vi.fn(),
      listPatients: vi.fn(),
      listExerciseTemplates: vi.fn(),
      getActivePlan: vi.fn(),
    },
  };
});

const PATIENT_1: PatientOut = {
  id: 'p-1',
  email: 'patient1@rehabcoach.dev',
  phone: null,
  preferred_language: 'en',
  created_at: '2025-01-01T00:00:00Z',
  profile: null,
};
const PATIENT_2: PatientOut = { ...PATIENT_1, id: 'p-2', email: 'patient2@rehabcoach.dev' };
const PATIENT_3: PatientOut = { ...PATIENT_1, id: 'p-3', email: 'patient3@rehabcoach.dev' };

function digestPatient(overrides: Partial<ClinicianDigestPatient>): ClinicianDigestPatient {
  return {
    patient_id: 'p-x',
    sessions_last_7d: 4,
    mean_quality_last_7d: 80,
    pending_dosage_requests: 0,
    open_alerts: 0,
    last_session_at: '2025-03-04T09:00:00Z',
    ...overrides,
  };
}

const PLAN: PlanOut = {
  id: 'plan-1',
  patient_id: 'p-1',
  clinician_id: 'c-1',
  start_date: '2025-02-20',
  end_date: null,
  status: 'active',
  created_at: '2025-02-20T00:00:00Z',
  items: [
    {
      id: 'item-1',
      plan_id: 'plan-1',
      exercise_template_id: TEMPLATE_A.id,
      side: 'right',
      sets: 2,
      reps: 10,
      hold_seconds: 3,
      frequency_per_day: 1,
      parameter_overrides: { targetAngleDeg: 150 },
    },
  ],
};

const REQUEST: DosageRequestOut = {
  id: 'req-1',
  patient_id: 'p-1',
  plan_item_id: 'item-1',
  requested_by: 'cg-1',
  field_changes: { sets: 3, reps: 12, parameter_overrides: { targetAngleDeg: 160 } },
  note: 'Patient is tolerating the current dose well',
  status: 'pending',
  resolved_by: null,
  resolved_at: null,
  created_at: '2025-03-04T08:00:00Z',
};

function mockBaseApi() {
  vi.mocked(api.getClinicianDigest).mockResolvedValue({
    patients: [
      digestPatient({ patient_id: 'p-3', mean_quality_last_7d: 95 }),
      digestPatient({ patient_id: 'p-1', open_alerts: 2, pending_dosage_requests: 1 }),
      digestPatient({ patient_id: 'p-2', mean_quality_last_7d: 40, sessions_last_7d: 2 }),
    ],
  });
  vi.mocked(api.listDosageRequests).mockResolvedValue([REQUEST]);
  vi.mocked(api.listPatients).mockResolvedValue([PATIENT_1, PATIENT_2, PATIENT_3]);
  vi.mocked(api.listExerciseTemplates).mockResolvedValue([TEMPLATE_A]);
  vi.mocked(api.getActivePlan).mockResolvedValue(PLAN);
}

describe('sortDigestPatients', () => {
  it('orders open alerts → pending requests → low quality first', () => {
    const sorted = sortDigestPatients([
      digestPatient({ patient_id: 'clean', mean_quality_last_7d: 95 }),
      digestPatient({ patient_id: 'lowq', mean_quality_last_7d: 30 }),
      digestPatient({ patient_id: 'req', pending_dosage_requests: 2 }),
      digestPatient({ patient_id: 'alerts', open_alerts: 1, mean_quality_last_7d: 10 }),
    ]);
    expect(sorted.map((p) => p.patient_id)).toEqual(['alerts', 'req', 'lowq', 'clean']);
  });

  it('treats null quality as needing review and uses sessions as tie-break', () => {
    const sorted = sortDigestPatients([
      digestPatient({ patient_id: 'good', mean_quality_last_7d: 90 }),
      digestPatient({ patient_id: 'nodata', mean_quality_last_7d: null, sessions_last_7d: 0 }),
      digestPatient({ patient_id: 'poor', mean_quality_last_7d: 40 }),
    ]);
    expect(sorted.map((p) => p.patient_id)).toEqual(['nodata', 'poor', 'good']);
  });
});

describe('describeFieldChanges', () => {
  it('renders current → requested when the plan item is known', () => {
    const text = describeFieldChanges(REQUEST.field_changes, PLAN.items[0]);
    expect(text).toBe('Sets: 2 → 3, Reps: 10 → 12, targetAngleDeg: 150 → 160');
  });

  it('renders requested values only when the plan item is unknown', () => {
    expect(describeFieldChanges({ sets: 4 })).toBe('Sets: 4');
  });
});

describe('requesterLabel', () => {
  it('distinguishes patient, caregiver and unknown requesters', () => {
    expect(requesterLabel({ ...REQUEST, requested_by: 'p-1' })).toBe('patient');
    expect(requesterLabel({ ...REQUEST, requested_by: 'cg-1' })).toBe('caregiver');
    expect(requesterLabel({ ...REQUEST, requested_by: null })).toBe('—');
  });
});

describe('formatRelativeTime', () => {
  it('renders ago-suffixes inside 30 days and a fallback beyond', () => {
    const now = new Date('2025-03-04T12:00:00Z');
    expect(formatRelativeTime('2025-03-04T11:30:00Z', now)).toBe('30 min ago');
    expect(formatRelativeTime('2025-03-04T09:00:00Z', now)).toBe('3h ago');
    expect(formatRelativeTime('2025-03-01T09:00:00Z', now)).toBe('3d ago');
    // >30 days falls back to a locale date (ordering differs by locale)
    expect(formatRelativeTime('2025-01-01T00:00:00Z', now)).toMatch(/Jan/);
    expect(formatRelativeTime('2025-01-01T00:00:00Z', now)).toMatch(/2025/);
    expect(formatRelativeTime(null, now)).toBe('—');
  });
});

describe('DigestPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBaseApi();
  });

  it('renders patients attention-first and the pending request queue', async () => {
    renderWithAuth(<DigestPage />);

    // attention-first ordering: p-1 (alerts+request) → p-2 (quality 40) → p-3
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('link', { name: /patient\d@rehabcoach\.dev/ });
    expect(rows.map((r) => r.textContent)).toEqual([
      'patient1@rehabcoach.dev',
      'patient2@rehabcoach.dev',
      'patient3@rehabcoach.dev',
    ]);
    expect(rows[0]).toHaveAttribute('href', '/patients/p-1');

    // badges
    expect(screen.getByText('2 alerts')).toBeInTheDocument();
    expect(screen.getByText('1 request')).toBeInTheDocument();
    expect(screen.getByText('40')).toBeInTheDocument();

    // request row: readable field changes incl. override + exercise name
    const row = await screen.findByTestId('dosage-request-req-1');
    expect(within(row).getByText('Seated Knee Extension')).toBeInTheDocument();
    expect(
      within(row).getByText('Sets: 2 → 3, Reps: 10 → 12, targetAngleDeg: 150 → 160'),
    ).toBeInTheDocument();
    expect(within(row).getByText(/tolerating the current dose/)).toBeInTheDocument();
    expect(within(row).getByText(/requested by caregiver/)).toBeInTheDocument();
  });

  it('approve calls resolve and removes the row', async () => {
    vi.mocked(api.resolveDosageRequest).mockResolvedValue({
      ...REQUEST,
      status: 'approved',
      resolved_by: 'c-1',
      resolved_at: '2025-03-04T10:00:00Z',
    });
    renderWithAuth(<DigestPage />);

    const row = await screen.findByTestId('dosage-request-req-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(api.resolveDosageRequest).toHaveBeenCalledWith(
        'test-access-token',
        'req-1',
        'approve',
      );
    });
    await waitFor(() => {
      expect(screen.queryByTestId('dosage-request-req-1')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Request approved for patient1@rehabcoach\.dev/)).toBeInTheDocument();
    // digest badge count decremented
    expect(screen.queryByText('1 request')).not.toBeInTheDocument();
  });

  it('reject calls resolve with the reject action', async () => {
    vi.mocked(api.resolveDosageRequest).mockResolvedValue({
      ...REQUEST,
      status: 'rejected',
      resolved_by: 'c-1',
      resolved_at: '2025-03-04T10:00:00Z',
    });
    renderWithAuth(<DigestPage />);

    const row = await screen.findByTestId('dosage-request-req-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Reject' }));

    await waitFor(() => {
      expect(api.resolveDosageRequest).toHaveBeenCalledWith('test-access-token', 'req-1', 'reject');
    });
  });

  it('409 refreshes the queue (already resolved elsewhere)', async () => {
    vi.mocked(api.resolveDosageRequest).mockRejectedValue(new ApiError(409, 'Already resolved'));
    vi.mocked(api.listDosageRequests).mockResolvedValueOnce([REQUEST]).mockResolvedValueOnce([]); // refreshed queue is empty
    renderWithAuth(<DigestPage />);

    const row = await screen.findByTestId('dosage-request-req-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));

    await waitFor(() => {
      expect(api.listDosageRequests).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('dosage-request-req-1')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/already resolved — refreshing/i)).toBeInTheDocument();
  });

  it('keeps the row and shows an inline error when resolve fails', async () => {
    vi.mocked(api.resolveDosageRequest).mockRejectedValue(new ApiError(500, 'Server error'));
    renderWithAuth(<DigestPage />);

    const row = await screen.findByTestId('dosage-request-req-1');
    fireEvent.click(within(row).getByRole('button', { name: 'Approve' }));

    expect(await within(row).findByRole('alert')).toHaveTextContent('Server error');
    // rollback: buttons are usable again
    expect(within(row).getByRole('button', { name: 'Approve' })).toBeEnabled();
  });
});
