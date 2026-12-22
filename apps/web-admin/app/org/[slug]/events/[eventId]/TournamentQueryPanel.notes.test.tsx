import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { API, EVENT_ID, openEventPage, type, type OpenedPage } from './archived-page.fixtures';
import { TournamentQueryPanel } from './TournamentQueryPanel';

/**
 * An answer's notes are read under it: Zoé asks for the fighters and sees 50 of 80. The API says the
 * list is cut; the panel drew that note for an empty answer only, so 50 read as everybody.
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
const ESTIMATE = { estimatedCostEur: 0.003, currentSpend: 0, cap: null, allowed: true };

let page: OpenedPage;
afterEach(() => page.unmount());

/** Asks a question the API answers with `answer` and `notes`; the paragraphs of the answer's box. */
async function paragraphsOf(answer: Record<string, unknown>, notes?: string[]) {
  const result = { ...answer, metadata: { tool_name: 'a_tool', arguments: {}, notes } };
  page = await openEventPage(
    <TournamentQueryPanel
      apiUrl={API}
      tournaments={[{ id: 't-1', name: 'Longsword' }]}
      readOnly={false}
    />,
    READS,
    {
      [`POST ${QUERY}/estimate`]: ESTIMATE,
      [`POST ${QUERY}`]: { kind: 'result', language: 'en', result, costEur: 0, totalSpendEur: 0 },
    },
  );
  const field = document.body.querySelector<HTMLInputElement>('#tournamentQueryQuestion')!;
  await act(async () => type(field, 'Who is here?'));
  // Long enough for the estimate's own delay to run out.
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  await page.settle();
  const ask = document.body.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
  await act(async () => ask.click());
  await page.settle();
  const metadata = [...document.body.querySelectorAll('button')].find(
    (button) => button.textContent === 'Metadata',
  );
  return [...metadata!.parentElement!.querySelectorAll('p')].map((p) => p.textContent);
}

const CUT = ['The list is cut: 1 of 2 fighters.', 'Ask for more (200 at most).'];

describe('the notes of an answer', () => {
  it.each([
    [
      'a list',
      { render_hint: 'list', title: 'Fighters', items: [{ label: 'Ada', value: 'Alpha' }] },
    ],
    ['a table', { render_hint: 'table', title: 'Top', columns: ['Rank'], rows: [{ Rank: 1 }] }],
    ['a card', { render_hint: 'card', title: 'Schedule', card: { Status: 'Complete' } }],
  ])('are under %s, each on its line', async (_, answer) => {
    expect(await paragraphsOf(answer, CUT)).toEqual(CUT);
  });

  it('are drawn once each when two read the same, with no complaint of React', async () => {
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const card = { render_hint: 'card', title: 'Schedule', card: { Status: 'Complete' } };
    expect(await paragraphsOf(card, ['Same.', 'Same.'])).toEqual(['Same.', 'Same.']);
    expect(complaint).not.toHaveBeenCalled();
    complaint.mockRestore();
  });

  it('are none when the answer has none', async () => {
    const list = {
      render_hint: 'list',
      title: 'Fighters',
      items: [{ label: 'Ada', value: 'Alpha' }],
    };
    expect(await paragraphsOf(list)).toEqual([]);
  });

  it('of an empty answer: the first is the answer, the others follow, none twice', async () => {
    const notes = ['No fighter is ranked.', 'Matches required to be ranked: 3 at least'];
    expect(await paragraphsOf({ render_hint: 'empty', title: 'No results' }, notes)).toEqual(notes);
  });
});
