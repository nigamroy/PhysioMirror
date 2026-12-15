import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ProtocolPanel } from '@/components/protocol-panel';
import { ApiError, api } from '@/lib/client';
import type { PlanOut, ProtocolTemplateOut } from '@/lib/types';
import {
  CLINICIAN_ME,
  TEMPLATE_A,
  TEMPLATE_B,
  fakeAuthValue,
  renderWithAuth,
} from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      listProtocolTemplates: vi.fn(),
      applyProtocol: vi.fn(),
    },
  };
});

const PROTOCOL_REVIEWED: ProtocolTemplateOut = {
  id: 'proto-1',
  key: 'tka_standard',
  indication: 'post-TKA',
  name: 'Standard TKA recovery',
  clinician_reviewed: true,
  weeks: [
    {
      week: 1,
      items: [
        {
          exercise_template_key: 'seated_knee_extension',
          sets: 3,
          reps: 10,
          hold_seconds: 2,
          frequency_per_day: 2,
        },
      ],
    },
    {
      week: 2,
      items: [
        {
          exercise_template_key: 'heel_slide',
          sets: 2,
          reps: 12,
          hold_seconds: 0,
          frequency_per_day: 1,
        },
      ],
    },
  ],
};

const PROTOCOL_UNREVIEWED: ProtocolTemplateOut = {
  id: 'proto-2',
  key: 'acl_experimental',
  indication: 'ACL strain',
  name: 'Experimental ACL protocol',
  clinician_reviewed: false,
  weeks: [
    {
      week: 1,
      items: [
        {
          exercise_template_key: 'unknown_move',
          sets: 1,
          reps: 5,
          hold_seconds: 0,
          frequency_per_day: 1,
        },
      ],
    },
  ],
};

const UPDATED_PLAN: PlanOut = {
  id: 'plan-1',
  patient_id: 'p-1',
  clinician_id: 'c-1',
  start_date: '2025-03-05',
  end_date: null,
  status: 'active',
  created_at: '2025-03-05T00:00:00Z',
  items: [],
};

function renderPanel(onApplied?: (plan: PlanOut) => void) {
  return renderWithAuth(
    <ProtocolPanel planId="plan-1" templates={[TEMPLATE_A, TEMPLATE_B]} onApplied={onApplied} />,
  );
}

describe('ProtocolPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.listProtocolTemplates).mockResolvedValue([
      PROTOCOL_REVIEWED,
      PROTOCOL_UNREVIEWED,
    ]);
  });

  it('fetches and renders the protocol list with indication + week count', async () => {
    renderPanel();

    expect(await screen.findByText('Standard TKA recovery')).toBeInTheDocument();
    expect(screen.getByText('Experimental ACL protocol')).toBeInTheDocument();
    expect(screen.getByText('post-TKA')).toBeInTheDocument();
    expect(screen.getByText('2 weeks')).toBeInTheDocument();
    expect(api.listProtocolTemplates).toHaveBeenCalledWith('test-access-token');
  });

  it('badges unreviewed protocols as needing clinician review', async () => {
    renderPanel();

    const reviewedCard = await screen.findByTestId('protocol-proto-1');
    const unreviewedCard = screen.getByTestId('protocol-proto-2');
    expect(within(reviewedCard).queryByText(/clinician review required/i)).toBeNull();
    expect(within(unreviewedCard).getByText(/clinician review required/i)).toBeInTheDocument();
  });

  it('expands a per-week preview with readable exercise names', async () => {
    renderPanel();

    const card = await screen.findByTestId('protocol-proto-1');
    // collapsed: no week content yet
    expect(within(card).queryByText('Week 1')).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: /standard tka recovery/i }));

    expect(within(card).getByText('Week 1')).toBeInTheDocument();
    expect(within(card).getByText('Week 2')).toBeInTheDocument();
    // template keys resolve to readable names via the page's template list
    expect(within(card).getByText('Seated Knee Extension')).toBeInTheDocument();
    expect(within(card).getByText(/3 × 10 · hold 2s · 2×\/day/)).toBeInTheDocument();

    // unknown keys fall back to the raw key
    const other = screen.getByTestId('protocol-proto-2');
    fireEvent.click(within(other).getByRole('button', { name: /experimental acl/i }));
    expect(within(other).getByText('unknown_move')).toBeInTheDocument();
  });

  it('applies a protocol with an idempotent client_request_id and confirms', async () => {
    vi.mocked(api.applyProtocol).mockResolvedValue(UPDATED_PLAN);
    const onApplied = vi.fn();
    renderPanel(onApplied);

    const card = await screen.findByTestId('protocol-proto-1');
    fireEvent.click(within(card).getByRole('button', { name: /standard tka recovery/i }));
    fireEvent.click(within(card).getByRole('button', { name: /apply to plan/i }));

    await waitFor(() => {
      expect(api.applyProtocol).toHaveBeenCalledWith('test-access-token', 'plan-1', {
        protocol_template_id: 'proto-1',
        client_request_id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        ),
      });
    });
    expect(onApplied).toHaveBeenCalledWith(UPDATED_PLAN);
    expect(await screen.findByRole('status')).toHaveTextContent(/applied/i);
  });

  it('shows the 422 detail (unknown exercise keys) as an inline error', async () => {
    vi.mocked(api.applyProtocol).mockRejectedValue(
      new ApiError(422, 'Unknown exercise template keys: unknown_move'),
    );
    const onApplied = vi.fn();
    renderPanel(onApplied);

    const card = await screen.findByTestId('protocol-proto-2');
    fireEvent.click(within(card).getByRole('button', { name: /experimental acl/i }));
    fireEvent.click(within(card).getByRole('button', { name: /apply to plan/i }));

    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveTextContent(/unknown_move/);
    expect(onApplied).not.toHaveBeenCalled();
  });

  it('renders nothing for non-clinician roles', () => {
    const patientMe = {
      ...CLINICIAN_ME,
      user: { ...CLINICIAN_ME.user, role: 'patient' },
    };
    const { container } = renderWithAuth(
      <ProtocolPanel planId="plan-1" templates={[TEMPLATE_A]} />,
      fakeAuthValue({ me: patientMe }),
    );

    expect(api.listProtocolTemplates).not.toHaveBeenCalled();
    expect(container).toBeEmptyDOMElement();
  });

  it('hides quietly on 403/404 instead of showing an error', async () => {
    vi.mocked(api.listProtocolTemplates).mockRejectedValue(new ApiError(403, 'Forbidden'));
    const { container } = renderPanel();

    await waitFor(() => expect(api.listProtocolTemplates).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
