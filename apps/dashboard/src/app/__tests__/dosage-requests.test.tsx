import { screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DosageRequestHistory } from '@/components/dosage-requests';
import { ApiError, api } from '@/lib/client';
import type { DosageRequestOut, PlanItemOut } from '@/lib/types';
import { renderWithAuth, TEMPLATE_A } from '@/test/helpers';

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
      listPatientDosageRequests: vi.fn(),
    },
  };
});

const ITEM: PlanItemOut = {
  id: 'item-1',
  plan_id: 'plan-1',
  exercise_template_id: TEMPLATE_A.id,
  side: 'right',
  sets: 2,
  reps: 10,
  hold_seconds: 3,
  frequency_per_day: 1,
  parameter_overrides: {},
};

function request(overrides: Partial<DosageRequestOut>): DosageRequestOut {
  return {
    id: 'req-1',
    patient_id: 'p-1',
    plan_item_id: 'item-1',
    requested_by: 'cg-1',
    field_changes: { sets: 3 },
    note: null,
    status: 'pending',
    resolved_by: null,
    resolved_at: null,
    created_at: '2025-03-04T08:00:00Z',
    ...overrides,
  };
}

describe('DosageRequestHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders status badges, changes and resolution time', async () => {
    vi.mocked(api.listPatientDosageRequests).mockResolvedValue([
      request({ id: 'req-1', status: 'pending', field_changes: { sets: 3 } }),
      request({
        id: 'req-2',
        status: 'approved',
        requested_by: 'p-1',
        field_changes: { reps: 12 },
        resolved_by: 'c-1',
        resolved_at: '2025-03-04T10:00:00Z',
      }),
      request({ id: 'req-3', status: 'rejected', field_changes: { hold_seconds: 5 } }),
    ]);

    renderWithAuth(
      <DosageRequestHistory
        patientId="p-1"
        itemLabel={() => 'Seated Knee Extension'}
        currentItem={() => ITEM}
      />,
    );

    const list = await screen.findByTestId('dosage-request-history');
    expect(list).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
    expect(screen.getByText('approved')).toBeInTheDocument();
    expect(screen.getByText('rejected')).toBeInTheDocument();
    // readable field changes against the current item
    expect(screen.getByText('Sets: 2 → 3')).toBeInTheDocument();
    expect(screen.getByText('Reps: 10 → 12')).toBeInTheDocument();
    expect(screen.getByText('Hold (s): 3 → 5')).toBeInTheDocument();
    expect(screen.getByText(/requested by patient · resolved/)).toBeInTheDocument();
    expect(api.listPatientDosageRequests).toHaveBeenCalledWith('test-access-token', 'p-1');
  });

  it('shows the empty state when there are no requests', async () => {
    vi.mocked(api.listPatientDosageRequests).mockResolvedValue([]);
    renderWithAuth(<DosageRequestHistory patientId="p-1" />);
    expect(await screen.findByText(/no dosage requests for this patient yet/i)).toBeInTheDocument();
  });

  it('shows an error message when the fetch fails', async () => {
    vi.mocked(api.listPatientDosageRequests).mockRejectedValue(new ApiError(403, 'Not allowed'));
    renderWithAuth(<DosageRequestHistory patientId="p-1" />);
    await waitFor(() => {
      expect(screen.getByText('Not allowed')).toBeInTheDocument();
    });
  });
});
