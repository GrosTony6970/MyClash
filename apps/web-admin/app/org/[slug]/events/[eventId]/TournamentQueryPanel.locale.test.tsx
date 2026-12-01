import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { API, EVENT_ID, openEventPage, type, type OpenedPage } from './archived-page.fixtures';
import { TournamentQueryPanel } from './TournamentQueryPanel';

/**
 * The panel tells the API the screen's language, and the API words the answer in it (rulings
 * 1138, 1140): Marie's screen is in French, so the answer is French even when she asks in English.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const QUERY = '/api/v1/tournaments/t-1/query';
const READS = {
  [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'published' },
  [`${QUERY}/history`]: { queries: [] },
  [`${QUERY}/settings`]: { accessPolicy: 'organizers_only', rateLimitPerHour: 60 },
};
const TAKEN = {
  [`POST ${QUERY}/estimate`]: {
    estimatedCostEur: 0.003,
    currentSpend: 0,
    cap: null,
    allowed: true,
  },
  [`POST ${QUERY}`]: { kind: 'clarification', language: 'fr', message: 'Précisez.', costEur: 0 },
};

/** Long enough for the estimate's own delay to run out. */
const afterTheEstimateDelay = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

/** The body of each POST the panel sent to `path`. */
function bodiesSentTo(path: string): unknown[] {
  return vi
    .mocked(apiRequest)
    .mock.calls.filter(([, sent, init]) => sent === path && init?.method === 'POST')
    .map(([, , init]) => init?.body);
}

let page: OpenedPage;
afterEach(() => page.unmount());

describe('the Tournament query panel on a French screen', () => {
  it('sends the screen language with the estimate and with the question', async () => {
    page = await openEventPage(
      <TournamentQueryPanel
        apiUrl={API}
        tournaments={[{ id: 't-1', name: 'Longsword' }]}
        readOnly={false}
      />,
      READS,
      TAKEN,
      { locale: 'fr' },
    );
    const field = document.body.querySelector<HTMLInputElement>('#tournamentQueryQuestion')!;

    await act(async () => type(field, 'Top 5 fighters by win rate'));
    await afterTheEstimateDelay();
    await page.settle();
    const ask = document.body.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
    await act(async () => ask.click());
    await page.settle();

    const question = { question: 'Top 5 fighters by win rate', locale: 'fr' };
    expect(bodiesSentTo(`${QUERY}/estimate`)).toEqual([question]);
    expect(bodiesSentTo(QUERY)).toEqual([question]);
  });
});
