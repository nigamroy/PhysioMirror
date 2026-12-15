import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionsTable } from '@/components/sessions-table';
import { api } from '@/lib/client';
import type { PainPoint, SessionOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      getSession: vi.fn(),
      getSessionTelemetry: vi.fn().mockResolvedValue({ faults: [], rep_scores: [] }),
      getSessionRecording: vi
        .fn()
        .mockRejectedValue(new actual.ApiError(404, 'Recording not found')),
      listSessionNotes: vi.fn().mockResolvedValue([]),
    },
  };
});

const SESSION: SessionOut = {
  id: 's-1',
  patient_id: 'p-1',
  plan_item_id: 'item-1',
  started_at: '2025-03-01T09:00:00Z',
  ended_at: '2025-03-01T09:12:00Z',
  completed: true,
  summary: { completedReps: 8, targetReps: 10, peakAngleDeg: 158.4 },
  app_version: '0.1.0',
  model_variant: 'blazepose_lite',
  created_at: '2025-03-01T09:12:00Z',
  rep_results: [
    { id: 'r-1', rep_index: 0, peak_angle: 150, valid: true, violations: [] },
    {
      id: 'r-2',
      rep_index: 1,
      peak_angle: 155,
      valid: false,
      violations: [{ code: 'too_fast' }],
    },
  ],
};

const PAIN: PainPoint[] = [
  { recorded_at: '2025-03-01T08:55:00Z', session_id: 's-1', timing: 'before', score: 3 },
  { recorded_at: '2025-03-01T09:12:00Z', session_id: 's-1', timing: 'after', score: 4 },
];

describe('SessionsTable drill-down', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches the session on expand and shows reps, violations, pain and ROM', async () => {
    vi.mocked(api.getSession).mockResolvedValue(SESSION);
    renderWithAuth(
      <SessionsTable
        sessions={[SESSION]}
        exerciseNameForItem={() => 'Seated Knee Extension'}
        painPoints={PAIN}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /session details/i }));

    await waitFor(() => {
      expect(api.getSession).toHaveBeenCalledWith('test-access-token', 's-1');
    });

    // per-rep rows
    expect(await screen.findByText('rep 1')).toBeInTheDocument();
    expect(screen.getByText('rep 2')).toBeInTheDocument();
    expect(screen.getByText('150°')).toBeInTheDocument();
    expect(screen.getByText('155°')).toBeInTheDocument();

    // violation + invalid flag on rep 2
    expect(screen.getByText(/too_fast/)).toBeInTheDocument();
    expect(screen.getByText('invalid')).toBeInTheDocument();

    // duration, ROM and pain before→after
    expect(screen.getByText('12 min')).toBeInTheDocument();
    expect(screen.getByText('158.4°')).toBeInTheDocument();
    expect(screen.getByText('3 → 4')).toBeInTheDocument();
  });

  it('does not refetch when collapsing and re-expanding', async () => {
    vi.mocked(api.getSession).mockResolvedValue(SESSION);
    renderWithAuth(<SessionsTable sessions={[SESSION]} exerciseNameForItem={() => 'Exercise'} />);

    const toggle = screen.getByRole('button', { name: /session details/i });
    fireEvent.click(toggle);
    await screen.findByText('rep 1');

    fireEvent.click(toggle); // collapse
    expect(screen.queryByText('rep 1')).not.toBeInTheDocument();

    fireEvent.click(toggle); // expand again — cached
    expect(await screen.findByText('rep 1')).toBeInTheDocument();
    expect(api.getSession).toHaveBeenCalledTimes(1);
  });

  it('shows an error inside the row when the fetch fails', async () => {
    vi.mocked(api.getSession).mockRejectedValue(new Error('boom'));
    renderWithAuth(<SessionsTable sessions={[SESSION]} exerciseNameForItem={() => 'Exercise'} />);

    fireEvent.click(screen.getByRole('button', { name: /session details/i }));
    expect(await screen.findByText(/failed to load session details/i)).toBeInTheDocument();
  });
});
