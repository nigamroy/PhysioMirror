import { fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/lib/client';
import type { PatientOut, PlanOut, SessionOut } from '@/lib/types';
import { renderWithAuth, TEMPLATE_A } from '@/test/helpers';

import PatientReportPage from '../(authed)/patients/[id]/report/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/patients/p-1/report',
  useParams: () => ({ id: 'p-1' }),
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
      getPatient: vi.fn(),
      getActivePlan: vi.fn(),
      listSessions: vi.fn(),
      painTrend: vi.fn(),
      listExerciseTemplates: vi.fn(),
      adherence: vi.fn(),
      getFaultTrends: vi.fn(),
      getSessionTelemetry: vi.fn().mockResolvedValue({ faults: [], rep_scores: [] }),
    },
  };
});

const PATIENT: PatientOut = {
  id: 'p-1',
  email: 'patient1@rehabcoach.dev',
  phone: '+1 555 0100',
  preferred_language: 'en',
  created_at: '2025-01-01T00:00:00Z',
  profile: {
    surgery_type: 'Total knee arthroplasty',
    surgery_date: '2025-02-01',
    notes: 'Seeded demo patient.',
  },
};

const PLAN: PlanOut = {
  id: 'plan-1',
  patient_id: 'p-1',
  clinician_id: 'c-1',
  start_date: '2025-02-20',
  end_date: '2025-03-20',
  status: 'active',
  created_at: '2025-02-20T00:00:00Z',
  items: [
    {
      id: 'item-1',
      plan_id: 'plan-1',
      exercise_template_id: TEMPLATE_A.id,
      side: 'right',
      sets: 3,
      reps: 10,
      hold_seconds: 3,
      frequency_per_day: 2,
      parameter_overrides: { targetAngleDeg: 160 },
    },
  ],
};

const SESSION: SessionOut = {
  id: 's-1',
  patient_id: 'p-1',
  plan_item_id: 'item-1',
  started_at: '2025-03-01T09:00:00Z',
  ended_at: '2025-03-01T09:12:00Z',
  completed: true,
  summary: { completedReps: 8, targetReps: 10 },
  app_version: '0.1.0',
  model_variant: 'blazepose_lite',
  created_at: '2025-03-01T09:12:00Z',
  rep_results: [],
};

describe('PatientReportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.print = vi.fn();
    vi.mocked(api.getPatient).mockResolvedValue(PATIENT);
    vi.mocked(api.getActivePlan).mockResolvedValue(PLAN);
    vi.mocked(api.listSessions).mockResolvedValue([SESSION]);
    vi.mocked(api.painTrend).mockResolvedValue([
      {
        recorded_at: '2025-03-01T09:12:00Z',
        session_id: 's-1',
        timing: 'after',
        score: 4,
        location: 'right knee',
      },
    ]);
    vi.mocked(api.listExerciseTemplates).mockResolvedValue([TEMPLATE_A]);
    vi.mocked(api.adherence).mockResolvedValue({
      patient_id: 'p-1',
      from_date: '2025-02-20',
      to_date: '2025-03-05',
      planned_sessions: 20,
      completed_sessions: 17,
      adherence_pct: 85,
    });
    vi.mocked(api.getFaultTrends).mockResolvedValue({
      items: [
        {
          exercise_id: 'seated_knee_extension',
          fault_key: 'ske_trunk_lean',
          severity: 'warning',
          count: 4,
          sessions_affected: 2,
          last_occurred_at: '2025-03-01T09:05:00Z',
        },
      ],
    });
  });

  it('renders the report sections with fixture data', async () => {
    renderWithAuth(<PatientReportPage />);

    expect(
      await screen.findByRole('heading', { name: /patient report — patient1@rehabcoach\.dev/i }),
    ).toBeInTheDocument();

    // plan period in the header
    expect(screen.getByText(/plan period/i)).toBeInTheDocument();

    // adherence summary
    expect(screen.getByText(/17 of 20 planned sessions/)).toBeInTheDocument();

    // per-exercise quality table (CapabilityPanel renders the fault row)
    expect(await screen.findByText('Mean quality')).toBeInTheDocument();

    // pain trend summary — includes the entry location
    expect(screen.getByText(/Latest:/)).toHaveTextContent('4/10 (after, right knee)');
    expect(screen.getByTestId('pain-chart')).toBeInTheDocument();

    // recent fault groups — prettified label (also the quality table's
    // "Top fault" cell, hence getAllByText), severity badge
    expect(screen.getAllByText('Leaning trunk forward').length).toBeGreaterThan(0);
    expect(screen.getAllByText('warning').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/4 across 2 sessions/).length).toBeGreaterThan(0);

    // plan items
    expect(screen.getAllByText('Seated Knee Extension').length).toBeGreaterThan(0);
    expect(screen.getByText('3 × 10')).toBeInTheDocument();

    // print button calls window.print
    fireEvent.click(screen.getByRole('button', { name: /print \/ save as pdf/i }));
    expect(window.print).toHaveBeenCalled();
  });
});
