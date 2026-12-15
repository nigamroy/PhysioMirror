import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CapabilityPanel } from '@/components/capability-panel';
import { api } from '@/lib/client';
import type { FaultTrendsOut, SessionOut, SessionTelemetryOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      getFaultTrends: vi.fn(),
      getSessionTelemetry: vi.fn(),
    },
  };
});

function session(id: string, started: string): SessionOut {
  return {
    id,
    patient_id: 'p-1',
    plan_item_id: 'item-1',
    started_at: started,
    ended_at: started,
    completed: true,
    summary: {},
    app_version: null,
    model_variant: null,
    created_at: started,
    rep_results: [],
  };
}

const TRENDS: FaultTrendsOut = {
  items: [
    {
      exercise_id: 'wall_squat',
      fault_key: 'wsq_knees_forward',
      severity: 'warning',
      count: 5,
      sessions_affected: 2,
      last_occurred_at: '2025-03-02T10:00:00Z',
    },
    {
      exercise_id: 'wall_squat',
      fault_key: 'wsq_rom',
      severity: 'info',
      count: 2,
      sessions_affected: 1,
      last_occurred_at: '2025-03-01T09:00:00Z',
    },
  ],
};

const TELEMETRY: SessionTelemetryOut = {
  faults: [],
  rep_scores: [
    { rep_index: 0, counted: true, quality_score: 80, fault_codes: [] },
    { rep_index: 1, counted: true, quality_score: 60, fault_codes: [] },
  ],
};

const sessions = [session('s-1', '2025-03-01T09:00:00Z'), session('s-2', '2025-03-02T09:00:00Z')];

describe('CapabilityPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getSessionTelemetry).mockResolvedValue(TELEMETRY);
  });

  it('renders per-exercise capability rows from trends + telemetry', async () => {
    vi.mocked(api.getFaultTrends).mockResolvedValue(TRENDS);
    renderWithAuth(
      <CapabilityPanel
        patientId="p-1"
        sessions={sessions}
        exerciseKeyForItem={() => 'wall_squat'}
        exerciseNameForKey={() => 'Wall Squat'}
      />,
    );

    await waitFor(() =>
      expect(api.getFaultTrends).toHaveBeenCalledWith('test-access-token', 'p-1', 30),
    );

    expect(await screen.findByText('Wall Squat')).toBeInTheDocument();
    // mean quality across both sessions' telemetry (80+60)/2 = 70
    expect(screen.getByText('70')).toBeInTheDocument();
    // aggregated fault stats: 5+2 = 7 faults, 2+1 = 3 sessions
    expect(screen.getByText(/7 across 3 sessions/)).toBeInTheDocument();
    // top fault prettified
    expect(screen.getByText('Knees past toes')).toBeInTheDocument();
    // adherence-separation note
    expect(screen.getByText(/Capability only/)).toBeInTheDocument();
  });

  it('renders the empty state when nothing is scored', async () => {
    vi.mocked(api.getFaultTrends).mockResolvedValue({ items: [] });
    vi.mocked(api.getSessionTelemetry).mockResolvedValue({ faults: [], rep_scores: [] });
    renderWithAuth(
      <CapabilityPanel
        patientId="p-1"
        sessions={sessions}
        exerciseKeyForItem={() => 'wall_squat'}
        exerciseNameForKey={(k) => k}
      />,
    );
    expect(await screen.findByText(/No scored sessions/)).toBeInTheDocument();
  });

  it('refetches fault trends when a window preset is clicked', async () => {
    vi.mocked(api.getFaultTrends).mockResolvedValue(TRENDS);
    renderWithAuth(
      <CapabilityPanel
        patientId="p-1"
        sessions={sessions}
        exerciseKeyForItem={() => 'wall_squat'}
        exerciseNameForKey={(k) => k}
      />,
    );

    // default window is 30 days
    await waitFor(() =>
      expect(api.getFaultTrends).toHaveBeenCalledWith('test-access-token', 'p-1', 30),
    );

    fireEvent.click(screen.getByRole('button', { name: '90 days' }));
    await waitFor(() =>
      expect(api.getFaultTrends).toHaveBeenCalledWith('test-access-token', 'p-1', 90),
    );
    expect(screen.getByRole('button', { name: '90 days' })).toHaveAttribute('aria-pressed', 'true');
  });
});
