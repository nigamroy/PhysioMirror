import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SessionNotes } from '@/components/session-notes';
import { ApiError, api } from '@/lib/client';
import type { SessionNoteOut } from '@/lib/types';
import { CLINICIAN_ME, renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      listSessionNotes: vi.fn(),
      createSessionNote: vi.fn(),
      deleteSessionNote: vi.fn(),
    },
  };
});

const NOTES: SessionNoteOut[] = [
  {
    id: 'n-1',
    session_id: 's-1',
    author_id: CLINICIAN_ME.user.id,
    author_name: 'Dr Alex Chen',
    body: 'Knee tracking improved on the second set.',
    created_at: '2025-03-01T10:00:00Z',
  },
  {
    id: 'n-2',
    session_id: 's-1',
    author_id: 'another-author',
    author_name: 'Dr Priya Rao',
    body: 'Watch the hip hike on rep 4.',
    created_at: '2025-03-01T10:05:00Z',
  },
];

describe('SessionNotes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists notes with author + body, delete only on own notes', async () => {
    vi.mocked(api.listSessionNotes).mockResolvedValue(NOTES);
    renderWithAuth(<SessionNotes sessionId="s-1" />);

    expect(
      await screen.findByText('Knee tracking improved on the second set.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Dr Alex Chen')).toBeInTheDocument();
    expect(screen.getByText('Watch the hip hike on rep 4.')).toBeInTheDocument();
    expect(screen.getByText('Dr Priya Rao')).toBeInTheDocument();

    // The signed-in clinician authored n-1 only.
    expect(
      screen.getByRole('button', { name: /delete note by dr alex chen/i }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /delete note by dr priya rao/i }),
    ).not.toBeInTheDocument();
  });

  it('posts a note with a client_request_id and appends it', async () => {
    vi.mocked(api.listSessionNotes).mockResolvedValue([]);
    vi.mocked(api.createSessionNote).mockImplementation(async (_token, _sessionId, body) => ({
      id: 'n-new',
      session_id: 's-1',
      author_id: CLINICIAN_ME.user.id,
      author_name: 'Dr Alex Chen',
      body: body.body,
      created_at: '2025-03-02T09:00:00Z',
    }));
    renderWithAuth(<SessionNotes sessionId="s-1" />);

    expect(await screen.findByText('No clinical notes yet.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('New clinical note'), {
      target: { value: 'Reviewed — looks good.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => {
      expect(api.createSessionNote).toHaveBeenCalledWith(
        'test-access-token',
        's-1',
        expect.objectContaining({
          body: 'Reviewed — looks good.',
          client_request_id: expect.any(String),
        }),
      );
    });
    expect(await screen.findByText('Reviewed — looks good.')).toBeInTheDocument();
  });

  it('deletes an own note via DELETE /notes/{id}', async () => {
    vi.mocked(api.listSessionNotes).mockResolvedValue(NOTES);
    vi.mocked(api.deleteSessionNote).mockResolvedValue(undefined);
    renderWithAuth(<SessionNotes sessionId="s-1" />);

    await screen.findByText('Knee tracking improved on the second set.');
    fireEvent.click(screen.getByRole('button', { name: /delete note by dr alex chen/i }));

    await waitFor(() =>
      expect(api.deleteSessionNote).toHaveBeenCalledWith('test-access-token', 'n-1'),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('Knee tracking improved on the second set.'),
      ).not.toBeInTheDocument(),
    );
  });

  it('shows an inline error when the post fails', async () => {
    vi.mocked(api.listSessionNotes).mockResolvedValue([]);
    vi.mocked(api.createSessionNote).mockRejectedValue(new ApiError(422, 'Body is too long'));
    renderWithAuth(<SessionNotes sessionId="s-1" />);

    await screen.findByText('No clinical notes yet.');
    fireEvent.change(screen.getByLabelText('New clinical note'), {
      target: { value: 'A note' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Body is too long');
  });

  it('hides quietly when the API answers 403', async () => {
    vi.mocked(api.listSessionNotes).mockRejectedValue(new ApiError(403, 'Forbidden'));
    const { container } = renderWithAuth(<SessionNotes sessionId="s-1" />);

    await waitFor(() => expect(api.listSessionNotes).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});
