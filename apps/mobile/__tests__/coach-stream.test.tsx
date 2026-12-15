import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';

import CoachScreen from '../src/app/(app)/coach';
import '../src/i18n';
import { renderWithProviders } from '../testing/helpers';
import { resetMockStores } from '../jest-setup';

// Streaming chat goes through expo/fetch; the JSON endpoints (motivation)
// still use global fetch — both are stubbed.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// eslint-disable-next-line import/first
import { fetch as expoFetch } from 'expo/fetch';

type ExpoFetchFn = (input: string, init?: unknown) => Promise<unknown>;
const expoFetchMock = expoFetch as unknown as jest.MockedFunction<ExpoFetchFn>;
const fetchMock = jest.fn<typeof fetch>();
const encoder = new TextEncoder();

/** Push-style ReadableStream the test feeds SSE frames into. */
class ScriptedStream {
  controller!: ReadableStreamDefaultController<Uint8Array>;
  readonly stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      this.controller = controller;
    },
  });

  push(text: string): void {
    this.controller.enqueue(encoder.encode(text));
  }

  close(): void {
    this.controller.close();
  }
}

function sseResponse(script: ScriptedStream) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: script.stream,
    json: () => Promise.resolve({}),
    text: () => Promise.resolve(''),
  };
}

const frame = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`;

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  expoFetchMock.mockReset();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  // The greeting call is the only non-stream request on this screen.
  fetchMock.mockResolvedValue(
    jsonResponse(200, { message: 'Stay strong — every rep counts!', model: 'test' }),
  );
});

async function renderAndGreet() {
  await renderWithProviders(<CoachScreen />);
  await screen.findByText('Stay strong — every rep counts!');
}

test('thinking streams live, then auto-collapses when the answer starts', async () => {
  const script = new ScriptedStream();
  expoFetchMock.mockResolvedValue(sseResponse(script));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'What is my plan today?');
  await user.press(screen.getByTestId('coach-send'));

  // Reasoning arrives token-by-token inside the expanded thinking card.
  script.push(frame('meta', { model: 'test-model' }));
  script.push(frame('thinking', { delta: 'The user wants ' }));
  script.push(frame('thinking', { delta: 'todays plan.' }));

  const thinkingText = await screen.findByTestId('coach-thinking-text');
  await waitFor(() => expect(thinkingText).toHaveTextContent('The user wants todays plan.'));

  // The first answer token collapses the reasoning card.
  script.push(frame('token', { delta: 'Today you have ' }));
  script.push(frame('token', { delta: '3 exercises.' }));
  script.push(frame('done', { finish_reason: 'stop' }));
  script.close();

  await screen.findByText(/3 exercises/);
  await waitFor(() => expect(screen.queryByTestId('coach-thinking-text')).toBeNull());

  // The collapsed header stays — tapping re-expands the reasoning.
  expect(screen.getByTestId('coach-thinking')).toBeTruthy();
  await user.press(screen.getByTestId('coach-thinking-toggle'));
  expect(await screen.findByTestId('coach-thinking-text')).toHaveTextContent(
    'The user wants todays plan.',
  );
});

test('tool events render status chips that flip when done', async () => {
  const script = new ScriptedStream();
  expoFetchMock.mockResolvedValue(sseResponse(script));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'How did last week go?');
  await user.press(screen.getByTestId('coach-send'));

  script.push(frame('tool', { id: 't1', name: 'get_recent_sessions', status: 'started' }));
  expect(await screen.findByText('Checking recent sessions…')).toBeTruthy();

  script.push(
    frame('tool', {
      id: 't1',
      name: 'get_recent_sessions',
      status: 'done',
      preview: '4 sessions',
    }),
  );
  expect(await screen.findByText('Checked recent sessions')).toBeTruthy();
  expect(screen.getByTestId('coach-tool-get_recent_sessions')).toBeTruthy();

  script.push(frame('token', { delta: 'You finished 4 sessions.' }));
  script.push(frame('done', { finish_reason: 'stop' }));
  script.close();

  await screen.findByText(/4 sessions/);
});

test('tokens accumulate in the bubble and the cursor disappears on done', async () => {
  const script = new ScriptedStream();
  expoFetchMock.mockResolvedValue(sseResponse(script));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'Any tips?');
  await user.press(screen.getByTestId('coach-send'));

  // While nothing has arrived yet the thinking card shows the typing dots.
  expect(await screen.findByTestId('ai-typing')).toBeTruthy();

  script.push(frame('token', { delta: 'Move **slowly** ' }));
  // The answer bubble mounts once the reveal drains the first characters.
  await waitFor(() =>
    expect(screen.getAllByTestId('ai-chat-coach').length).toBeGreaterThanOrEqual(2),
  );
  const bubble = screen.getAllByTestId('ai-chat-coach').at(-1);
  await waitFor(() => expect(bubble).toHaveTextContent(/Move slowly/));

  script.push(frame('token', { delta: 'and breathe.' }));
  await waitFor(() => expect(bubble).toHaveTextContent(/Move slowly and breathe\./));
  expect(screen.getByTestId('coach-cursor')).toBeTruthy();

  script.push(frame('done', { finish_reason: 'stop' }));
  script.close();
  await waitFor(() => expect(screen.queryByTestId('coach-cursor')).toBeNull());
});

test('the send button morphs into stop and aborts the stream', async () => {
  const script = new ScriptedStream();
  expoFetchMock.mockResolvedValue(sseResponse(script));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'Tell me everything.');
  await user.press(screen.getByTestId('coach-send'));

  script.push(frame('token', { delta: 'Partial answer…' }));
  const stop = await screen.findByTestId('coach-stop');
  await waitFor(() =>
    expect(screen.getAllByTestId('ai-chat-coach').at(-1)).toHaveTextContent(/Partial answer…/),
  );

  await user.press(stop);

  // Stream aborts: send returns, cursor goes, partial text is kept.
  await waitFor(() => expect(screen.getByTestId('coach-send')).toBeTruthy());
  expect(screen.queryByTestId('coach-cursor')).toBeNull();
  expect(screen.getAllByTestId('ai-chat-coach').at(-1)).toHaveTextContent(/Partial answer…/);
});

test('a stream error event shows an inline error bubble with retry', async () => {
  const failing = new ScriptedStream();
  const retryScript = new ScriptedStream();
  expoFetchMock
    .mockResolvedValueOnce(sseResponse(failing))
    .mockResolvedValueOnce(sseResponse(retryScript));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'Hello?');
  await user.press(screen.getByTestId('coach-send'));

  failing.push(frame('error', { code: 'ai_unavailable', message: 'down' }));
  failing.close();

  expect(await screen.findByTestId('coach-error')).toBeTruthy();
  expect(
    screen.getByText("The coach couldn't finish that reply — check your connection and retry."),
  ).toBeTruthy();

  await user.press(screen.getByTestId('coach-retry'));
  retryScript.push(frame('token', { delta: 'Second try works.' }));
  retryScript.push(frame('done', { finish_reason: 'stop' }));
  retryScript.close();

  await waitFor(() =>
    expect(screen.getAllByTestId('ai-chat-coach').at(-1)).toHaveTextContent('Second try works.'),
  );
  expect(screen.queryByTestId('coach-error')).toBeNull();
});

test('a network failure also lands on the inline error row', async () => {
  expoFetchMock.mockRejectedValue(new Error('offline'));
  const user = userEvent.setup();

  await renderAndGreet();
  await user.type(screen.getByTestId('coach-input'), 'Hello?');
  await user.press(screen.getByTestId('coach-send'));

  expect(await screen.findByTestId('coach-error')).toBeTruthy();
});
