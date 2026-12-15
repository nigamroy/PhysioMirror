import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { AlertsPanel } from '@/components/alerts-panel';
import { api } from '@/lib/client';
import type { AlertOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      acknowledgeAlert: vi.fn(),
    },
  };
});

const ALERT: AlertOut = {
  id: 'alert-1',
  patient_id: 'p-1',
  type: 'high_pain',
  severity: 'critical',
  payload: { score: 8, timing: 'after' },
  acknowledged_by: null,
  acknowledged_at: null,
  created_at: '2025-03-01T10:00:00Z',
};

const ALERT_2: AlertOut = {
  id: 'alert-2',
  patient_id: 'p-1',
  type: 'inactivity',
  severity: 'info',
  payload: { days_inactive: 3 },
  acknowledged_by: null,
  acknowledged_at: null,
  created_at: '2025-03-02T10:00:00Z',
};

describe('AlertsPanel', () => {
  it('acknowledges an alert via the API and reports back', async () => {
    const updated: AlertOut = {
      ...ALERT,
      acknowledged_by: 'c-1',
      acknowledged_at: '2025-03-05T12:00:00Z',
    };
    vi.mocked(api.acknowledgeAlert).mockResolvedValue(updated);
    const onAcknowledged = vi.fn();

    renderWithAuth(<AlertsPanel alerts={[ALERT]} onAcknowledged={onAcknowledged} />);

    // alert row inside the list (type label also appears as a filter chip)
    const list = screen.getByRole('list');
    expect(within(list).getByText('High pain')).toBeInTheDocument();
    expect(screen.getAllByText('critical').length).toBeGreaterThan(0);

    // payload is behind the expander
    expect(screen.queryByText('score')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /show details/i }));
    expect(screen.getByText('score')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /acknowledge/i }));

    await waitFor(() => {
      expect(api.acknowledgeAlert).toHaveBeenCalledWith('test-access-token', 'alert-1');
    });
    await waitFor(() => {
      expect(onAcknowledged).toHaveBeenCalledWith(updated);
    });
  });

  it('filters alerts by type and severity chips', () => {
    renderWithAuth(<AlertsPanel alerts={[ALERT, ALERT_2]} />);

    // both visible initially (labels are scoped to the list — the same
    // strings also appear as filter chips)
    const alertRows = () => screen.queryAllByRole('listitem');
    expect(alertRows()).toHaveLength(2);

    // chip "Pain increase" filters both out
    fireEvent.click(screen.getByRole('button', { name: 'Pain increase' }));
    expect(alertRows()).toHaveLength(0);
    expect(screen.getByText(/no alerts match/i)).toBeInTheDocument();

    // clear filters restores the list
    fireEvent.click(screen.getByRole('button', { name: /clear filters/i }));
    expect(alertRows()).toHaveLength(2);

    // severity chip: 'info' keeps only the inactivity alert
    fireEvent.click(screen.getByRole('button', { name: 'info' }));
    const list = screen.getByRole('list');
    expect(within(list).queryByText('High pain')).not.toBeInTheDocument();
    expect(within(list).getByText('Inactivity')).toBeInTheDocument();
  });

  it('does not offer acknowledge for already-acknowledged alerts', () => {
    renderWithAuth(
      <AlertsPanel
        alerts={[{ ...ALERT, acknowledged_at: '2025-03-02T00:00:00Z', acknowledged_by: 'c-1' }]}
      />,
    );
    expect(screen.queryByRole('button', { name: /acknowledge/i })).not.toBeInTheDocument();
    expect(screen.getByText('acknowledged')).toBeInTheDocument();
  });

  it('renders the calm empty state when there are no alerts', () => {
    renderWithAuth(<AlertsPanel alerts={[]} />);
    expect(screen.getByText(/all clear/i)).toBeInTheDocument();
  });
});
