// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import { mapMatchRow, type MatchSummary } from './match-row';

/**
 * What the bout's page says of its own reads, through the real page: a read that failed is no
 * update. `use-match-live-channel.test.tsx` holds what the hook does with that answer.
 */
const wire = vi.hoisted(() => ({
  status: null as ((status: string) => void) | null,
  /** The channel's handler for the bout's own row. */
  bout: null as ((payload: unknown) => void) | null,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: { table: string }, handler: (payload: unknown) => void) => {
      if (spec.table === 'matches') wire.bout = handler;
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getPublicApiUrl: () => 'https://api.test',
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** Ada (red) against Mary (blue), running: the page polls every five seconds. */
const BOUT = {
  id: 'm-1',
  status: 'running',
  red_score: 1,
  blue_score: 0,
  red_registration_id: 'reg-ada',
  blue_registration_id: 'reg-mary',
};
const SUMMARY: MatchSummary = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  redName: 'Ada Lovelace',
  blueName: 'Mary Somerville',
  redClub: null,
  blueClub: null,
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 1,
  phaseType: 'pool',
  matchFormat: null,
  scoringConfig: null,
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
};

type Answer = 'read' | 'refused' | 'no network';
/** What the next read of the bout, and of its Exchanges, comes to. */
let answers: { bout: Answer; exchanges: Answer };
const bodyOf = (url: string) =>
  url.endsWith('/m-1') ? BOUT : url.endsWith('/summary') ? SUMMARY : [];
const fetchMock = vi.fn(async (url: string) => {
  const answer = url.endsWith('/m-1')
    ? answers.bout
    : url.endsWith('/exchanges')
      ? answers.exchanges
      : 'read';
  if (answer === 'no network') throw new TypeError('Failed to fetch');
  const ok = answer === 'read';
  return { ok, status: ok ? 200 : 503, json: async () => bodyOf(url) };
});

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  answers = { bout: 'read', exchanges: 'read' };
  vi.mocked(apiRequest).mockImplementation(async () => ({ ok: true, data: [] }) as never);
  vi.stubGlobal('fetch', fetchMock);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MatchLiveView
          matchId="m-1"
          eventSlug="test-event"
          initialMatch={mapMatchRow(BOUT)}
          initialScorers={null}
          initialSummary={SUMMARY}
          initialExchanges={[]}
          initialCorrections={[]}
          initialPenalties={[]}
          initialProtests={[]}
          initialLineups={[]}
          initialHeadToHead={null}
          backHref="/e/test-event/home"
          backLabelKey="publicApp.tournament.backToEventHome"
          sharePath="/e/test-event/match/m-1"
        />
      </I18nProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.mocked(apiRequest).mockReset();
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const say = (status: string) => act(async () => wire.status?.(status));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** The channel brings a hit for red. */
const hit = () => act(async () => wire.bout?.({ new: { ...BOUT, red_score: 2 } }));

describe('a poll that fails is no update', () => {
  it.each([
    ['the bout is refused', { bout: 'refused', exchanges: 'read' }],
    ['the Exchanges alone are refused', { bout: 'read', exchanges: 'refused' }],
    ['there is no network', { bout: 'no network', exchanges: 'no network' }],
  ] as const)('%s, three polls in a row: the page says "Not updating"', async (_what, failing) => {
    await say('CHANNEL_ERROR');
    await wait(5_000);
    expect(host.textContent).toContain('Slower updates');

    answers = failing;
    await wait(17_000);
    expect(host.textContent).toContain('Not updating');
  });
});

describe('the read when the channel is up', () => {
  it('its first join sends no request: the server has just read the bout', async () => {
    await say('SUBSCRIBED');
    await wait(1_000);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it.each([
    { answer: 'read', ticks: 1, says: 'read the bout arms the page: the next hit ticks' },
    { answer: 'refused', ticks: 0, says: 'was refused arms nothing: the next hit is still' },
  ] as const)('after a drop, a catch-up that $says', async ({ answer, ticks }) => {
    answers = { bout: 'refused', exchanges: 'refused' };
    await say('CHANNEL_ERROR');
    answers = { bout: answer, exchanges: answer };
    await say('SUBSCRIBED');
    await wait(0);

    await hit();
    expect(host.querySelector('.motion-numeral')?.textContent).toBe('2');
    expect(host.querySelectorAll('.motion-tick-up')).toHaveLength(ticks);
  });
});
