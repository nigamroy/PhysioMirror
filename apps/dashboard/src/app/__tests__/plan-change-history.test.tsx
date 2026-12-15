import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PlanChangeHistory } from '@/components/plan-change-history';
import { api } from '@/lib/client';
import type { PlanChangeOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      getPlanChanges: vi.fn(),
    },
  };
});

const CHANGES: PlanChangeOut[] = [
  {
    id: 'c-2',
    actor_id: 'u-1',
    actor_role: 'clinician',
    change_type: 'update',
    payload: { status: 'active', items: [{ reps: 10 }, { reps: 12 }] },
    created_at: '2025-03-02T10:00:00Z',
  },
  {
    id: 'c-1',
    actor_id: 'u-1',
    actor_role: 'clinician',
    change_type: 'create',
    payload: { start_date: '2025-03-01', status: 'draft' },
    created_at: '2025-03-01T09:00:00Z',
  },
];

describe('PlanChangeHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders role badge, change type, timestamp and readable payload', async () => {
    vi.mocked(api.getPlanChanges).mockResolvedValue(CHANGES);
    renderWithAuth(<PlanChangeHistory planId="plan-1" />);

    await waitFor(() =>
      expect(api.getPlanChanges).toHaveBeenCalledWith('test-access-token', 'plan-1'),
    );

    expect(await screen.findByText('Plan updated')).toBeInTheDocument();
    expect(screen.getByText('Plan created')).toBeInTheDocument();
    expect(screen.getAllByText('clinician')).toHaveLength(2);
    // Payload rendered as key:value text, not a JSON blob.
    expect(screen.getByText('status: active')).toBeInTheDocument();
    expect(screen.getByText('items: 2 items')).toBeInTheDocument();
    expect(screen.queryByText(/\{.*\}/)).not.toBeInTheDocument();
  });

  it('renders an empty state when there is no history', async () => {
    vi.mocked(api.getPlanChanges).mockResolvedValue([]);
    renderWithAuth(<PlanChangeHistory planId="plan-1" />);
    expect(await screen.findByText(/No changes recorded/)).toBeInTheDocument();
  });

  it('shows the API error when the fetch fails', async () => {
    vi.mocked(api.getPlanChanges).mockRejectedValue(new Error('boom'));
    renderWithAuth(<PlanChangeHistory planId="plan-1" />);
    expect(await screen.findByText(/Failed to load change history/)).toBeInTheDocument();
  });
});
