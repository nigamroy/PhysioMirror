import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/lib/client';
import type { PatientOut, PlanOut, SessionOut } from '@/lib/types';
import { renderWithAuth, TEMPLATE_A, TEMPLATE_B } from '@/test/helpers';

import PatientDetailPage from '../(authed)/patients/[id]/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/patients/p-1',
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
      getSession: vi.fn(),
      getSessionTelemetry: vi.fn().mockResolvedValue({ faults: [], rep_scores: [] }),
      getSessionRecording: vi
        .fn()
        .mockRejectedValue(new actual.ApiError(404, 'Recording not found')),
      getFaultTrends: vi.fn().mockResolvedValue({ items: [] }),
      listPatientDosageRequests: vi.fn().mockResolvedValue([]),
      listAlerts: vi.fn(),
      painTrend: vi.fn(),
      listExerciseTemplates: vi.fn(),
      adherence: vi.fn(),
      romTrend: vi.fn(),
      acknowledgeAlert: vi.fn(),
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
    {
      id: 'item-2',
      plan_id: 'plan-1',
      exercise_template_id: TEMPLATE_B.id,
      side: 'right',
      sets: 2,
      reps: 12,
      hold_seconds: 0,
      frequency_per_day: 2,
      parameter_overrides: {},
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
  rep_results: [
    { id: 'r-1', rep_index: 0, peak_angle: 150, valid: true, violations: [] },
    { id: 'r-2', rep_index: 1, peak_angle: 155, valid: false, violations: [] },
  ],
};

describe('PatientDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getPatient).mockResolvedValue(PATIENT);
    vi.mocked(api.getActivePlan).mockResolvedValue(PLAN);
    vi.mocked(api.listSessions).mockResolvedValue([SESSION]);
    vi.mocked(api.listAlerts).mockResolvedValue([]);
    vi.mocked(api.painTrend).mockResolvedValue([
      { recorded_at: '2025-03-01T09:00:00Z', session_id: 's-1', timing: 'before', score: 3 },
      { recorded_at: '2025-03-01T09:12:00Z', session_id: 's-1', timing: 'after', score: 4 },
    ]);
    vi.mocked(api.listExerciseTemplates).mockResolvedValue([TEMPLATE_A, TEMPLATE_B]);
    vi.mocked(api.adherence).mockResolvedValue({
      patient_id: 'p-1',
      from_date: '2025-02-20',
      to_date: '2025-03-05',
      planned_sessions: 20,
      completed_sessions: 17,
      adherence_pct: 85,
    });
    vi.mocked(api.romTrend).mockResolvedValue([
      { session_id: 's-1', recorded_at: '2025-03-01T09:00:00Z', max_peak_angle: 155 },
    ]);
  });

  it('renders profile, plan items, sessions and both charts', async () => {
    renderWithAuth(<PatientDetailPage />);

    // profile
    expect(
      await screen.findByRole('heading', { name: 'patient1@rehabcoach.dev' }),
    ).toBeInTheDocument();

    // fixtures are dated 2025 — widen the default 30-day window to "All"
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('Total knee arthroplasty')).toBeInTheDocument();
    expect(screen.getByText('adherence 85%')).toBeInTheDocument();

    // plan items table — exercise names resolved from templates
    // (name also appears in sessions table + ROM selector, hence getAllByText)
    expect(screen.getAllByText('Seated Knee Extension').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Heel Slide').length).toBeGreaterThan(0);
    expect(screen.getByText('3 × 10')).toBeInTheDocument();
    expect(screen.getByText('targetAngleDeg: 160')).toBeInTheDocument();

    // sessions row: 8/10 reps, 50% valid
    expect(screen.getByText('8 / 10')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();

    // charts (fixed-size recharts render as SVG even under jsdom)
    expect(await screen.findByTestId('rom-chart')).toBeInTheDocument();
    expect(screen.getByTestId('pain-chart')).toBeInTheDocument();

    // ROM selector lists both plan items
    const selector = screen.getByLabelText(/plan item for rom trend/i);
    expect(selector).toBeInTheDocument();
    await waitFor(() => {
      expect(api.romTrend).toHaveBeenCalledWith('test-access-token', 'item-1');
    });

    // dosage-request history section (empty for this fixture)
    expect(await screen.findByText(/no dosage requests for this patient yet/i)).toBeInTheDocument();
  });

  it('offers create-plan when the patient has no active plan', async () => {
    vi.mocked(api.getActivePlan).mockResolvedValue(null);
    vi.mocked(api.listSessions).mockResolvedValue([]);
    renderWithAuth(<PatientDetailPage />);

    expect(
      await screen.findByRole('heading', { name: 'patient1@rehabcoach.dev' }),
    ).toBeInTheDocument();
    const createLink = screen.getByRole('link', { name: /create plan/i });
    expect(createLink).toHaveAttribute('href', '/patients/p-1/plan/edit');
    expect(screen.getByText(/no sessions recorded yet/i)).toBeInTheDocument();
  });
});
