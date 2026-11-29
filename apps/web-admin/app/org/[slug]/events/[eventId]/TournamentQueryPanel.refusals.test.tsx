import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { en, fr } from '@myclash/i18n';
import {
  API,
  EVENT_ID,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from './archived-page.fixtures';
import { TournamentQueryPanel } from './TournamentQueryPanel';

/**
 * The panel's four refusals reach the organiser in the screen's language (ruling 1142): the API
 * names each by a `code`, and web-admin says the sentence. A code it does not know shows the
 * API's own `detail`.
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
const ESTIMATE = {
  [`POST ${QUERY}/estimate`]: {
    estimatedCostEur: 0.003,
    currentSpend: 0,
    cap: null,
    allowed: true,
  },
};

const failure = (status: number, code: string | null, detail = 'The API sentence, in English.') =>
  ({
    ok: false as const,
    kind: 'http' as const,
    status,
    detail,
    code,
    details: null,
    validationErrors: null,
  }) as never;

const afterTheEstimateDelay = () => act(() => new Promise((resolve) => setTimeout(resolve, 300)));

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(taken: Record<string, unknown>, locale: 'en' | 'fr') {
  page = await openEventPage(
    <TournamentQueryPanel
      apiUrl={API}
      tournaments={[{ id: 't-1', name: 'Longsword' }]}
      readOnly={false}
    />,
    READS,
    { ...ESTIMATE, ...taken },
    { locale },
  );
}

/** The red line under the form: the panel's own error, or null. */
const shown = () => document.body.querySelector('p.text-danger')?.textContent ?? null;

async function askAQuestion() {
  const field = document.body.querySelector<HTMLInputElement>('#tournamentQueryQuestion')!;
  await act(async () => type(field, 'Top 5 fighters by win rate'));
  await afterTheEstimateDelay();
  await page.settle();
  const ask = document.body.querySelector<HTMLButtonElement>('form button[type="submit"]')!;
  await act(async () => ask.click());
  await page.settle();
}

async function saveTheSettings() {
  const save = [...document.body.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === en.actions.save || button.textContent === fr.actions.save,
  )!;
  await act(async () => save.click());
  await page.settle();
}

const ON_A_QUESTION = [
  ['query_question_too_long', 400, 'questionTooLong'],
  ['query_rate_limit_reached', 400, 'rateLimitReached'],
  ['query_no_ai_provider', 404, 'noAiProvider'],
] as const;

describe('a refused question on the panel', () => {
  it.each(ON_A_QUESTION)('%s is said in French on a French screen', async (code, status, key) => {
    await open({ [`POST ${QUERY}`]: refused(failure(status, code)) }, 'fr');
    await askAQuestion();
    expect(shown()).toBe(fr.organizer.tournamentQuery.refusals[key]);
  });

  it.each(ON_A_QUESTION)(
    '%s is said in English on an English screen',
    async (code, status, key) => {
      await open({ [`POST ${QUERY}`]: refused(failure(status, code)) }, 'en');
      await askAQuestion();
      expect(shown()).toBe(en.organizer.tournamentQuery.refusals[key]);
    },
  );

  it('shows the API detail for a code it does not know', async () => {
    await open({ [`POST ${QUERY}`]: refused(failure(400, 'a_future_code')) }, 'fr');
    await askAQuestion();
    expect(shown()).toBe('The API sentence, in English.');
  });

  it('does not take an inherited property name for a code', async () => {
    await open({ [`POST ${QUERY}`]: refused(failure(400, 'toString')) }, 'fr');
    await askAQuestion();
    expect(shown()).toBe('The API sentence, in English.');
  });
});

describe('a refused save of the panel settings', () => {
  it.each(['fr', 'en'] as const)('query_rate_limit_range is said in %s', async (locale) => {
    await open(
      { [`PATCH ${QUERY}/settings`]: refused(failure(400, 'query_rate_limit_range')) },
      locale,
    );
    await saveTheSettings();
    const words = locale === 'fr' ? fr : en;
    expect(shown()).toBe(words.organizer.tournamentQuery.refusals.rateLimitRange);
  });

  it('shows the API detail for a code it does not know', async () => {
    await open({ [`PATCH ${QUERY}/settings`]: refused(failure(400, 'BAD_REQUEST')) }, 'fr');
    await saveTheSettings();
    expect(shown()).toBe('The API sentence, in English.');
  });
});
