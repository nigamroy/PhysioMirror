import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClinicianBriefPanel } from '@/components/clinician-brief-panel';
import { renderWithAuth } from '@/test/helpers';

const encoder = new TextEncoder();

/** The live controller for the most recent mocked fetch's SSE stream. */
let streamController: ReadableStreamDefaultController<Uint8Array>;
let lastSignal: AbortSignal | null | undefined;

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Enqueue a raw chunk and flush the stream reader's microtasks. */
async function emit(raw: string) {
  await act(async () => {
    streamController.enqueue(encoder.encode(raw));
  });
}

async function closeStream() {
  await act(async () => {
    try {
      streamController.close();
    } catch {
      // already closed — the client cancels the reader after done/error
    }
  });
}

const fetchMock = vi.fn((_input: unknown, init?: RequestInit) => {
  lastSignal = init?.signal;
  return Promise.resolve(
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    ),
  );
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  lastSignal = undefined;
});

describe('ClinicianBriefPanel', () => {
  it('streams tokens progressively, shows reasoning/tool hints and finalises on done', async () => {
    renderWithAuth(<ClinicianBriefPanel patientId="p-stream" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    // streaming UI: Cancel button + status line + blinking cursor
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();

    await emit(sse('meta', { model: 'brief-v1' }));
    await emit(sse('thinking', { delta: 'raw reasoning never shown' }));
    expect(screen.getByText('Analyzing patient data…')).toBeInTheDocument();
    expect(screen.queryByText(/raw reasoning/)).not.toBeInTheDocument();

    await emit(sse('tool', { id: 't1', name: 'recent_sessions', status: 'running' }));
    expect(screen.getByText('Checking recent sessions…')).toBeInTheDocument();

    await emit(sse('token', { delta: 'Adherence is ' }));
    expect(await screen.findByText(/Adherence is/)).toBeInTheDocument();
    // status hint is replaced by the streaming text
    expect(screen.queryByText('Checking recent sessions…')).not.toBeInTheDocument();

    await emit(sse('token', { delta: 'strong.' }));
    await emit(
      sse('done', { finish_reason: 'stop', text: 'Adherence is strong.', model: 'brief-v1' }),
    );
    await closeStream();

    expect(await screen.findByText('Adherence is strong.')).toBeInTheDocument();
    expect(screen.getByText(/model brief-v1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('uses accumulated tokens when done carries no text', async () => {
    renderWithAuth(<ClinicianBriefPanel patientId="p-accum" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await emit(sse('token', { delta: 'Draft ' }));
    await emit(sse('token', { delta: 'summary.' }));
    await emit(sse('done', { finish_reason: 'stop' }));
    await closeStream();

    expect(await screen.findByText('Draft summary.')).toBeInTheDocument();
    expect(screen.getByText(/model unknown/)).toBeInTheDocument();
  });

  it('marks cache-hit results as served from cache', async () => {
    renderWithAuth(<ClinicianBriefPanel patientId="p-cache" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await emit(sse('token', { delta: 'Cached brief.' }));
    await emit(
      sse('done', { finish_reason: 'stop', text: 'Cached brief.', cached: true, model: 'm' }),
    );
    await closeStream();

    expect(await screen.findByText('Cached brief.')).toBeInTheDocument();
    expect(screen.getByText(/served from cache/)).toBeInTheDocument();
  });

  it('shows the error UI on a stream error event and offers retry', async () => {
    renderWithAuth(<ClinicianBriefPanel patientId="p-error" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await emit(sse('token', { delta: 'partial text' }));
    await emit(sse('error', { code: 'model_error', message: 'upstream exploded' }));
    await closeStream();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('upstream exploded');
    // retry is possible again and no streaming UI remains
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('maps a 503 HTTP failure to the service-down notice', async () => {
    fetchMock.mockImplementationOnce(() =>
      Promise.resolve(
        new Response(JSON.stringify({ detail: 'model unavailable' }), { status: 503 }),
      ),
    );
    renderWithAuth(<ClinicianBriefPanel patientId="p-503" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'AI unavailable — the brief service is temporarily down. Patient data above is unaffected.',
    );
  });

  it('cancel aborts the in-flight stream and discards partial text', async () => {
    renderWithAuth(<ClinicianBriefPanel patientId="p-cancel" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await emit(sse('token', { delta: 'Partial draft' }));
    expect(await screen.findByText(/Partial draft/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.getByText(/No brief generated yet/)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Partial draft/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate' })).toBeInTheDocument();
    expect(lastSignal?.aborted).toBe(true);

    // the settled stream produces no error
    await closeStream();
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('aborts the stream when the panel unmounts', async () => {
    const { unmount } = renderWithAuth(<ClinicianBriefPanel patientId="p-unmount" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await screen.findByRole('button', { name: 'Cancel' });

    unmount();
    expect(lastSignal?.aborted).toBe(true);
    await closeStream();
  });
});
