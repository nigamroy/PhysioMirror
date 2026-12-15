import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { NudgeComposer } from '@/components/nudge-composer';
import { ApiError, api } from '@/lib/client';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      sendNudge: vi.fn(),
    },
  };
});

describe('NudgeComposer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('opens the panel, fills a preset for the chosen kind and sends', async () => {
    vi.mocked(api.sendNudge).mockResolvedValue(undefined);
    renderWithAuth(<NudgeComposer patientId="p-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Send encouragement' }));

    // kind selector
    fireEvent.click(screen.getByRole('button', { name: 'Check-in' }));
    // preset chip fills the textarea
    fireEvent.click(screen.getByRole('button', { name: /how is the plan going/i }));
    const textarea = screen.getByLabelText('Nudge message');
    expect(textarea).toHaveValue('How is the plan going? Anything sore or difficult?');
    // character counter
    expect(screen.getByText(/\/500/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send nudge' }));

    await waitFor(() =>
      expect(api.sendNudge).toHaveBeenCalledWith(
        'test-access-token',
        'p-1',
        expect.objectContaining({
          kind: 'check_in',
          body: 'How is the plan going? Anything sore or difficult?',
          client_request_id: expect.any(String),
        }),
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Nudge sent.');
  });

  it('sends free text with the default kind', async () => {
    vi.mocked(api.sendNudge).mockResolvedValue(undefined);
    renderWithAuth(<NudgeComposer patientId="p-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Send encouragement' }));
    fireEvent.change(screen.getByLabelText('Nudge message'), {
      target: { value: 'Proud of your consistency this week.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send nudge' }));

    await waitFor(() =>
      expect(api.sendNudge).toHaveBeenCalledWith(
        'test-access-token',
        'p-1',
        expect.objectContaining({ kind: 'encouragement' }),
      ),
    );
  });

  it('shows the API error inline on 403', async () => {
    vi.mocked(api.sendNudge).mockRejectedValue(new ApiError(403, 'Not linked to this patient'));
    renderWithAuth(<NudgeComposer patientId="p-1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Send encouragement' }));
    fireEvent.change(screen.getByLabelText('Nudge message'), { target: { value: 'Hi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send nudge' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Not linked to this patient');
  });
});
