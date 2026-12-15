import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SessionTelemetry } from '@/components/session-telemetry';
import type { SessionOut, SessionTelemetryOut } from '@/lib/types';

const SESSION: SessionOut = {
  id: 's-1',
  patient_id: 'p-1',
  plan_item_id: 'item-1',
  started_at: '2025-03-01T09:00:00Z',
  ended_at: '2025-03-01T09:10:00Z',
  completed: true,
  summary: {},
  app_version: null,
  model_variant: null,
  created_at: '2025-03-01T09:10:00Z',
  rep_results: [],
};

const TELEMETRY: SessionTelemetryOut = {
  rep_scores: [
    { rep_index: 0, counted: true, quality_score: 92, fault_codes: [] },
    { rep_index: 1, counted: true, quality_score: 61, fault_codes: ['wsq_rom'] },
    { rep_index: 2, counted: false, quality_score: 30, fault_codes: ['wsq_knees_forward'] },
  ],
  faults: [
    {
      id: 'f1',
      exercise_id: 'wall_squat',
      fault_key: 'wsq_knees_forward',
      severity: 'warning',
      joint_or_landmark: 'left_knee',
      rep_index: 2,
      occurred_at_ms: 5200,
      created_at: '2025-03-01T09:05:00Z',
    },
    {
      id: 'f2',
      exercise_id: 'wall_squat',
      fault_key: 'wsq_rom',
      severity: 'info',
      joint_or_landmark: null,
      rep_index: 1,
      occurred_at_ms: 3100,
      created_at: '2025-03-01T09:03:00Z',
    },
  ],
};

describe('SessionTelemetry', () => {
  it('renders the verdict line, quality strip and grouped faults', () => {
    render(<SessionTelemetry session={SESSION} telemetry={TELEMETRY} />);

    // Verdict: 2 of 3 counted, 2 faults, 1 uncounted, dominant fault.
    expect(screen.getByTestId('session-verdict')).toHaveTextContent(
      '2/3 reps counted · 2 form faults · 1 rep not counted · mostly: knees past toes',
    );

    // Grouped fault list — labels, not raw keys.
    expect(screen.getByText('Knees past toes')).toBeInTheDocument();
    expect(screen.getByText('Hold depth not reached')).toBeInTheDocument();
    expect(screen.queryByText(/wsq_/)).not.toBeInTheDocument();

    // Rep quality strip: 3 bars, one uncounted.
    expect(screen.getByLabelText('Rep 1: quality 92')).toBeInTheDocument();
    expect(screen.getByLabelText('Rep 3: quality 30, not counted')).toBeInTheDocument();
  });

  it('filters the fault list when a rep bar is clicked', () => {
    render(<SessionTelemetry session={SESSION} telemetry={TELEMETRY} />);

    fireEvent.click(screen.getByLabelText('Rep 3: quality 30, not counted'));
    expect(screen.getByText('Form faults — rep 3')).toBeInTheDocument();
    expect(screen.getByText('Knees past toes')).toBeInTheDocument();
    expect(screen.queryByText('Hold depth not reached')).not.toBeInTheDocument();

    // Click again to clear the filter.
    fireEvent.click(screen.getByLabelText('Rep 3: quality 30, not counted'));
    expect(screen.getByText('Hold depth not reached')).toBeInTheDocument();
  });

  it('shows tracking quality when the summary carries it', () => {
    const s = { ...SESSION, summary: { trackingLostCount: 2, trackingDropoutPct: 8 } };
    render(<SessionTelemetry session={s} telemetry={TELEMETRY} />);
    expect(screen.getByTestId('tracking-quality')).toHaveTextContent(
      'tracking lost ×2 · pose lost ~8% of session',
    );
  });

  it('degrades gracefully for pre-telemetry sessions', () => {
    render(<SessionTelemetry session={SESSION} telemetry={null} />);
    expect(screen.getByText(/No telemetry recorded/)).toBeInTheDocument();
    expect(screen.queryByTestId('session-verdict')).not.toBeInTheDocument();
  });

  it('still renders a verdict from legacy summary when telemetry is null', () => {
    const s = {
      ...SESSION,
      summary: { completedReps: 8, targetReps: 10 },
      rep_results: [{ id: 'r1', rep_index: 0, peak_angle: 150, valid: true, violations: [] }],
    };
    render(<SessionTelemetry session={s} telemetry={null} />);
    expect(screen.getByTestId('session-verdict')).toHaveTextContent('8/10 reps counted');
  });
});
