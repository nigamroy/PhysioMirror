import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RecordingReplay } from '@/components/recording-replay';
import { ApiError, api } from '@/lib/client';
import type { RecordingLandmark, SessionRecordingOut } from '@/lib/types';
import { renderWithAuth } from '@/test/helpers';

vi.mock('@/lib/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/client')>();
  return {
    ...actual,
    api: {
      getSessionRecording: vi.fn(),
    },
  };
});

function landmarks(x: number, visibility = 0.95): RecordingLandmark[] {
  // 33 landmarks — a small fan so bones have length.
  return Array.from({ length: 33 }, (_, i) => ({
    x: x + (i % 6) * 0.05,
    y: 0.15 + Math.floor(i / 6) * 0.14,
    z: 0,
    visibility,
  }));
}

function recording(overrides: Partial<SessionRecordingOut> = {}): SessionRecordingOut {
  return {
    id: 'rec-1',
    session_id: 's-1',
    patient_id: 'p-1',
    exercise_id: 'wall_squat',
    frame_count: 3,
    fps: 10,
    truncated: false,
    uploadable_at_submit: true,
    rep_ranges: [{ repIndex: 0, startIndex: 0, endIndex: 1 }],
    payload: {
      exerciseId: 'wall_squat',
      scenario: 'recorded',
      fps: 10,
      expected: {},
      frames: [
        { timestampMs: 0, landmarks: landmarks(0.2), imageSize: { width: 1280, height: 720 } },
        { timestampMs: 100, landmarks: landmarks(0.3), imageSize: { width: 1280, height: 720 } },
        { timestampMs: 200, landmarks: landmarks(0.4), imageSize: { width: 1280, height: 720 } },
      ],
    },
    created_at: '2025-03-01T09:10:00Z',
    ...overrides,
  };
}

describe('RecordingReplay', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not fetch until clicked, then renders the player', async () => {
    vi.mocked(api.getSessionRecording).mockResolvedValue(recording());
    renderWithAuth(<RecordingReplay sessionId="s-1" />);

    expect(api.getSessionRecording).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /view recording/i }));
    await waitFor(() =>
      expect(api.getSessionRecording).toHaveBeenCalledWith('test-access-token', 's-1'),
    );

    expect(await screen.findByTestId('replay-canvas')).toBeInTheDocument();
    // joints drawn for frame 1
    expect(screen.getByTestId('replay-joint-0')).toBeInTheDocument();
    expect(screen.getByText('frame 1/3 · 0.0s')).toBeInTheDocument();
    // rep badge: frame 0 is inside rep range [0,1]
    expect(screen.getByText('rep 1')).toBeInTheDocument();
  });

  it('aspect-corrects landmark x via imageSize', async () => {
    vi.mocked(api.getSessionRecording).mockResolvedValue(recording());
    renderWithAuth(<RecordingReplay sessionId="s-1" />);
    fireEvent.click(screen.getByRole('button', { name: /view recording/i }));

    const joint = await screen.findByTestId('replay-joint-0');
    // x=0.2 · aspect(1280/720) ≈ 0.3556 — not the raw 0.2.
    expect(Number(joint.getAttribute('cx'))).toBeCloseTo(0.2 * (1280 / 720), 4);
    expect(Number(joint.getAttribute('cy'))).toBeCloseTo(0.15, 4);
  });

  it('shows the unavailable note on 404', async () => {
    vi.mocked(api.getSessionRecording).mockRejectedValue(new ApiError(404, 'Not found'));
    renderWithAuth(<RecordingReplay sessionId="s-1" />);
    fireEvent.click(screen.getByRole('button', { name: /view recording/i }));

    expect(await screen.findByText(/No recording available/)).toBeInTheDocument();
  });

  it('shows the truncated badge and scrubs via the range input', async () => {
    vi.mocked(api.getSessionRecording).mockResolvedValue(recording({ truncated: true }));
    renderWithAuth(<RecordingReplay sessionId="s-1" />);
    fireEvent.click(screen.getByRole('button', { name: /view recording/i }));

    expect(await screen.findByText('truncated recording')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Scrub recording'), { target: { value: '2' } });
    expect(screen.getByText('frame 3/3 · 0.2s')).toBeInTheDocument();
    // frame 2 is outside rep range [0,1] — no rep badge.
    expect(screen.queryByText('rep 1')).not.toBeInTheDocument();
  });
});
