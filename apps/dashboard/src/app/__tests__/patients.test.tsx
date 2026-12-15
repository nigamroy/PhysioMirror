import { screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/lib/client';
import type { PatientOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

import PatientsPage from '../(authed)/patients/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/patients',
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
      listPatients: vi.fn(),
      listAlerts: vi.fn(),
      adherence: vi.fn(),
    },
  };
});

const PATIENT_1: PatientOut = {
  id: 'p-1',
  email: 'patient1@rehabcoach.dev',
  phone: null,
  preferred_language: 'en',
  created_at: '2025-01-01T00:00:00Z',
  profile: { surgery_type: 'Total knee arthroplasty', surgery_date: '2025-02-01', notes: null },
};

const PATIENT_2: PatientOut = {
  id: 'p-2',
  email: 'patient2@rehabcoach.dev',
  phone: null,
  preferred_language: 'en',
  created_at: '2025-01-01T00:00:00Z',
  profile: { surgery_type: 'ACL reconstruction', surgery_date: '2025-02-15', notes: null },
};

describe('PatientsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders patients with adherence and alert badges', async () => {
    vi.mocked(api.listPatients).mockResolvedValue([PATIENT_1, PATIENT_2]);
    vi.mocked(api.listAlerts).mockResolvedValue([
      {
        id: 'a-1',
        patient_id: 'p-1',
        type: 'high_pain',
        severity: 'critical',
        payload: {},
        acknowledged_by: null,
        acknowledged_at: null,
        created_at: '2025-03-01T10:00:00Z',
      },
      {
        id: 'a-2',
        patient_id: 'p-1',
        type: 'inactivity',
        severity: 'info',
        payload: {},
        acknowledged_by: null,
        acknowledged_at: null,
        created_at: '2025-03-02T10:00:00Z',
      },
    ]);
    vi.mocked(api.adherence).mockImplementation(async (_t, patientId) => ({
      patient_id: patientId,
      from_date: '2025-02-20',
      to_date: '2025-03-05',
      planned_sessions: 20,
      completed_sessions: patientId === 'p-1' ? 17 : 5,
      adherence_pct: patientId === 'p-1' ? 85 : 25,
    }));

    renderWithAuth(<PatientsPage />);

    expect(await screen.findByText('patient1@rehabcoach.dev')).toBeInTheDocument();
    expect(screen.getByText('patient2@rehabcoach.dev')).toBeInTheDocument();
    expect(screen.getByText(/total knee arthroplasty/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('adherence 85%')).toBeInTheDocument();
    });
    expect(screen.getByText('adherence 25%')).toBeInTheDocument();
    expect(screen.getByText('2 alerts')).toBeInTheDocument();
    expect(screen.getByText('no alerts')).toBeInTheDocument();

    // linked through to the detail page
    const link = screen.getByText('patient1@rehabcoach.dev').closest('a');
    expect(link).toHaveAttribute('href', '/patients/p-1');
  });
});
