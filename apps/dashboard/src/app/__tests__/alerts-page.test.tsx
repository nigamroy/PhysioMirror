import { screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/lib/client';
import type { AlertOut, PatientOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

import AlertsPage from '../(authed)/alerts/page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/alerts',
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
      acknowledgeAlert: vi.fn(),
    },
  };
});

const PATIENT: PatientOut = {
  id: 'p-1',
  email: 'patient1@rehabcoach.dev',
  phone: null,
  preferred_language: 'en',
  created_at: '2025-01-01T00:00:00Z',
  profile: { surgery_type: 'Total knee arthroplasty', surgery_date: '2025-02-01', notes: null },
};

const ALERT: AlertOut = {
  id: 'a-1',
  patient_id: 'p-1',
  type: 'high_pain',
  severity: 'critical',
  payload: { score: 8 },
  acknowledged_by: null,
  acknowledged_at: null,
  created_at: '2025-03-01T10:00:00Z',
};

describe('AlertsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('aggregates alerts across patients with links to each patient', async () => {
    vi.mocked(api.listPatients).mockResolvedValue([PATIENT]);
    vi.mocked(api.listAlerts).mockResolvedValue([ALERT]);

    renderWithAuth(<AlertsPage />);

    expect(await screen.findByRole('heading', { name: 'Alerts', level: 1 })).toBeInTheDocument();
    // "High pain" appears both as a filter chip and as the row label
    const list = screen.getByRole('list');
    expect(within(list).getByText('High pain')).toBeInTheDocument();
    expect(screen.getByText(/1 unacknowledged across your patients/i)).toBeInTheDocument();

    // global feed — no patient_id filter on the API call
    expect(api.listAlerts).toHaveBeenCalledWith('test-access-token');

    const link = screen.getByRole('link', { name: 'patient1@rehabcoach.dev' });
    expect(link).toHaveAttribute('href', '/patients/p-1');
  });

  it('renders the calm empty state when there are no alerts', async () => {
    vi.mocked(api.listPatients).mockResolvedValue([PATIENT]);
    vi.mocked(api.listAlerts).mockResolvedValue([]);

    renderWithAuth(<AlertsPage />);

    expect(await screen.findByText(/all clear/i)).toBeInTheDocument();
  });

  it('shows an error block when the request fails', async () => {
    vi.mocked(api.listPatients).mockResolvedValue([]);
    vi.mocked(api.listAlerts).mockRejectedValue(new Error('down'));

    renderWithAuth(<AlertsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/failed to load alerts/i);
    await waitFor(() => expect(screen.queryByText(/loading alerts/i)).not.toBeInTheDocument());
  });
});
