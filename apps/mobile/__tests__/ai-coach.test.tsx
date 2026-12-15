import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, userEvent, waitFor } from '@testing-library/react-native';

import CoachScreen from '../src/app/(app)/coach';
import '../src/i18n';
import { renderWithProviders } from '../testing/helpers';
import { resetMockStores } from '../jest-setup';

// Chat now streams over expo/fetch (SSE); motivation/insights stay on the
// plain global fetch. Both transports are stubbed here.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// eslint-disable-next-line import/first
import { fetch as expoFetch } from 'expo/fetch';

type ExpoFetchFn = (input: string, init?: unknown) => Promise<unknown>;
const expoFetchMock = expoFetch as unknown as jest.MockedFunction<ExpoFetchFn>;
const fetchMock = jest.fn<typeof fetch>();
const encoder = new TextEncoder();

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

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

const tokenFrame = (delta: string) => `event: token\ndata: ${JSON.stringify({ delta })}\n\n`;

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  expoFetchMock.mockReset();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockImplementation((input) => {
    if (String(input).includes('/ai/motivation')) {
      return Promise.resolve(
        jsonResponse(200, { message: 'Stay strong — every rep counts!', model: 'test' }),
      );
    }
    return Promise.resolve(jsonResponse(404, { error: { code: 'not_found' } }));
  });
});

test('shows the motivational greeting and the persistent disclaimer', async () => {
  await renderWithProviders(<CoachScreen />);

  expect(await screen.findByText('Stay strong — every rep counts!')).toBeTruthy();
  expect(screen.getByTestId('coach-disclaimer')).toBeTruthy();
  expect(
    screen.getByText('General guidance only — for medical concerns contact your care team.'),
  ).toBeTruthy();
});

test('falls back to the localized greeting when motivation fails', async () => {
  fetchMock.mockImplementation((input) => {
    if (String(input).includes('/ai/motivation')) {
      return Promise.resolve(jsonResponse(503, { error: { code: 'ai_unavailable' } }));
    }
    return Promise.resolve(jsonResponse(404, { error: { code: 'not_found' } }));
  });

  await renderWithProviders(<CoachScreen />);

  expect(
    await screen.findByText(
      "Hi! I'm your AI exercise coach. Ask me anything about today's exercises.",
    ),
  ).toBeTruthy();
});

test('quick prompts fill the input', async () => {
  const user = userEvent.setup();

  await renderWithProviders(<CoachScreen />);
  await screen.findByTestId('coach-quick-prompts');

  await user.press(screen.getByTestId('quick-setup'));

  expect(screen.getByTestId('coach-input').props.value).toBe('How do I set up my phone?');
});

test('sending a message appends it and renders the streamed coach reply', async () => {
  expoFetchMock.mockResolvedValue(
    sseResponse([
      tokenFrame('Keep your knee '),
      tokenFrame('straight and move slowly.'),
      'event: done\ndata: {"finish_reason":"stop"}\n\n',
    ]),
  );
  const user = userEvent.setup();

  await renderWithProviders(<CoachScreen />);
  await screen.findByText('Stay strong — every rep counts!');

  await user.type(screen.getByTestId('coach-input'), 'How is my knee doing?');
  await user.press(screen.getByTestId('coach-send'));

  // User message appended, then the assistant reply streams in.
  expect(await screen.findByText('How is my knee doing?')).toBeTruthy();
  await waitFor(() =>
    expect(screen.getAllByTestId('ai-chat-coach').at(-1)).toHaveTextContent(
      'Keep your knee straight and move slowly.',
    ),
  );

  // POST /ai/chat carried the conversation (greeting + user message).
  const chatCall = expoFetchMock.mock.calls.find(([input]) =>
    String(input).includes('/ai/chat'),
  ) as unknown as [string, { body: string }];
  const body = JSON.parse(chatCall[1].body) as { messages: { role: string; content: string }[] };
  expect(body.messages.at(-1)).toEqual({ role: 'user', content: 'How is my knee doing?' });
});

test('shows a typing indicator while the reply is in flight', async () => {
  let resolveChat: (response: unknown) => void = () => {};
  expoFetchMock.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveChat = resolve;
      }),
  );
  const user = userEvent.setup();

  await renderWithProviders(<CoachScreen />);
  await screen.findByText('Stay strong — every rep counts!');

  await user.type(screen.getByTestId('coach-input'), 'Any tips?');
  await user.press(screen.getByTestId('coach-send'));

  expect(await screen.findByTestId('ai-typing')).toBeTruthy();

  resolveChat(sseResponse([tokenFrame('Breathe steadily.'), 'event: done\ndata: {}\n\n']));
  await waitFor(() =>
    expect(screen.getAllByTestId('ai-chat-coach').at(-1)).toHaveTextContent('Breathe steadily.'),
  );
});

test('a failed send shows an inline error row with retry, not a crash', async () => {
  expoFetchMock.mockResolvedValue({
    ok: false,
    status: 503,
    headers: { get: () => 'application/json' },
    body: null,
    json: () => Promise.resolve({ error: { code: 'ai_unavailable' } }),
    text: () => Promise.resolve(''),
  });
  const user = userEvent.setup();

  await renderWithProviders(<CoachScreen />);
  await screen.findByText('Stay strong — every rep counts!');

  await user.type(screen.getByTestId('coach-input'), 'Hello?');
  await user.press(screen.getByTestId('coach-send'));

  expect(await screen.findByTestId('coach-error')).toBeTruthy();
  expect(screen.getByTestId('coach-retry')).toBeTruthy();
});
