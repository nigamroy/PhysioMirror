import { beforeEach, expect, jest, test } from '@jest/globals';
import { screen, waitFor } from '@testing-library/react-native';

import { AiInsightCard } from '../src/components/AiInsightCard';
import '../src/i18n';
import { renderWithProviders } from '../testing/helpers';
import { resetMockStores } from '../jest-setup';

const fetchMock = jest.fn<typeof fetch>();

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
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});

test('renders the AI insights card with title and insight rows', async () => {
  fetchMock.mockResolvedValue(
    jsonResponse(200, {
      insights: [
        { title: 'Consistency is improving', body: 'You completed 4 of 5 planned sessions.' },
        { title: 'Knee angle trending up', body: 'Peak extension improved by 4° this week.' },
      ],
      generated_at: '2025-01-10T08:00:00Z',
      model: 'test-model',
    }),
  );

  await renderWithProviders(<AiInsightCard locale="en" />);

  expect(await screen.findByText('AI insights')).toBeTruthy();
  expect(screen.getByText('Consistency is improving')).toBeTruthy();
  expect(screen.getByText('You completed 4 of 5 planned sessions.')).toBeTruthy();
  expect(screen.getByText('Knee angle trending up')).toBeTruthy();
  expect(screen.getByText('AI-generated · informational only')).toBeTruthy();

  // Locale forwarded as the ?locale= query param.
  const [url] = fetchMock.mock.calls[0] as unknown as [string, unknown];
  expect(url).toContain('/api/v1/ai/insights?locale=en');
});

test('hides when the worker returns 503 ai_unavailable', async () => {
  fetchMock.mockResolvedValue(jsonResponse(503, { error: { code: 'ai_unavailable' } }));

  await renderWithProviders(<AiInsightCard locale="en" />);

  await waitFor(() => expect(screen.queryByTestId('ai-insight-card')).toBeNull());
});

test('hides on network failure', async () => {
  fetchMock.mockRejectedValue(new Error('offline'));

  await renderWithProviders(<AiInsightCard locale="hi" />);

  await waitFor(() => expect(screen.queryByTestId('ai-insight-card')).toBeNull());
});
