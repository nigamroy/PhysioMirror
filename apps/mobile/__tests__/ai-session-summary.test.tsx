import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react-native';

import { AiSessionSummary } from '../src/components/AiSessionSummary';
import '../src/i18n';
import { saveTokens } from '../src/lib/storage';
import { renderWithProviders } from '../testing/helpers';
import { resetMockStores } from '../jest-setup';

// The summary endpoint is SSE now — served through expo/fetch.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// eslint-disable-next-line import/first
import { fetch as expoFetch } from 'expo/fetch';

type ExpoFetchFn = (input: string, init?: unknown) => Promise<unknown>;
const expoFetchMock = expoFetch as unknown as jest.MockedFunction<ExpoFetchFn>;
const encoder = new TextEncoder();

/** One-shot SSE body: emits the given frames then closes. */
function sseResponse(frames: string[]) {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      controller.close();
    },
  });
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: stream,
    json: () => Promise.resolve({}),
    text: () => Promise.resolve(''),
  };
}

const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  expoFetchMock.mockReset();
});

test('renders nothing and never fetches when sessionId is null', async () => {
  await renderWithProviders(<AiSessionSummary sessionId={null} exerciseName="Knee extension" />);

  expect(screen.queryByTestId('ai-session-summary')).toBeNull();
  expect(expoFetchMock).not.toHaveBeenCalled();
});

test('shows a shimmer placeholder while the summary is generating', async () => {
  expoFetchMock.mockReturnValue(new Promise(() => {}));

  await renderWithProviders(<AiSessionSummary sessionId="sess-1" exerciseName="Knee extension" />);

  expect(await screen.findByTestId('ai-summary-loading')).toBeTruthy();
});

test('streams the summary text and shows the AI-generated tag on done', async () => {
  await saveTokens({ accessToken: 'test-token', refreshToken: 'test-refresh' });
  expoFetchMock.mockResolvedValue(
    sseResponse([
      frame('token', { delta: 'Steady reps with ' }),
      frame('token', { delta: 'good control.' }),
      frame('done', { finish_reason: 'stop', model: 'test-model', cached: false }),
    ]),
  );

  await renderWithProviders(<AiSessionSummary sessionId="sess-1" exerciseName="Knee extension" />);

  await waitFor(() =>
    expect(screen.getByTestId('ai-summary-text')).toHaveTextContent(
      'Steady reps with good control.',
    ),
  );
  expect(await screen.findByText('AI-generated · informational only')).toBeTruthy();

  // Bearer JWT attached from SecureStore, like lib/client.ts.
  const [, init] = expoFetchMock.mock.calls[0] as unknown as [
    string,
    { headers: Record<string, string> },
  ];
  expect(init.headers.Authorization).toBe('Bearer test-token');
  expect(init.headers.Accept).toBe('text/event-stream');
});

test('a cache hit arrives as one full-text token plus done payload', async () => {
  expoFetchMock.mockResolvedValue(
    sseResponse([
      frame('token', { delta: 'Cached summary text.' }),
      frame('done', { text: 'Cached summary text.', cached: true, model: 'test-model' }),
    ]),
  );

  await renderWithProviders(<AiSessionSummary sessionId="sess-1" exerciseName="Knee extension" />);

  await waitFor(() =>
    expect(screen.getByTestId('ai-summary-text')).toHaveTextContent('Cached summary text.'),
  );
  expect(await screen.findByTestId('ai-summary-tag')).toBeTruthy();
});

test('hides entirely when the worker returns 503 ai_unavailable', async () => {
  expoFetchMock.mockResolvedValue({
    ok: false,
    status: 503,
    headers: { get: () => 'application/json' },
    body: null,
    json: () => Promise.resolve({ error: { code: 'ai_unavailable' } }),
    text: () => Promise.resolve(''),
  });

  await renderWithProviders(<AiSessionSummary sessionId="sess-1" exerciseName="Knee extension" />);

  await waitFor(() => expect(screen.queryByTestId('ai-session-summary')).toBeNull());
});

test('hides entirely on network failure', async () => {
  expoFetchMock.mockRejectedValue(new Error('offline'));

  await renderWithProviders(<AiSessionSummary sessionId="sess-1" exerciseName="Knee extension" />);

  await waitFor(() => expect(screen.queryByTestId('ai-session-summary')).toBeNull());
});
