// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { BoutScorers } from '@myclash/types/public-team';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import { mapMatchRow, type ExchangeRow, type MatchSummary } from './match-row';
import MatchPage from './(bout)/page';

/**
 * "Who scored" on the bout page, end to end (slice 4 plan, A8; call 15): the server page reads it
 * for a bout completed between two teams, with the login, and hands it down; the live view hands
 * the part the bout as the channel pushes it, so a bout that ends while the page is open is read.
 */
const wire = vi.hoisted(() => ({
  bindings: [] as Array<{ spec: Record<string, string>; handler: (payload: unknown) => void }>,
  status: null as ((status: string) => void) | null,
}));

vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: Record<string, string>, handler: (payload: unknown) => void) => {
      wire.bindings.push({ spec, handler });
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
// The declared pair's channel (slice 5, `use-match-orders.ts`) says nothing here.
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({
  getPublicApiUrl: () => 'https://api.test',
  getServerApiUrl: () => 'http://api.internal',
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (name === 'sb-access-token' ? { value: 'tok' } : undefined),
  }),
  headers: async () => new Headers(),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SCORERS = '/api/v1/matches/m-1/team-scorers';

const ANSWER: BoutScorers = {
  rounds: [{ round: 1, red: 15, blue: 12, zeroed: false }],
  roundsWon: { red: 0, blue: 0 },
  duels: null,
  red: {
    rows: [
      {
        name: 'Anna Martin',
        position: 1,
        removed: false,
        fighterSlug: null,
        byRound: [{ round: 1, scored: 15, taken: 12 }],
        scored: 15,
        taken: 12,
      },
    ],
    fromCards: [{ round: 1, points: 0 }],
    fromCorrections: [],
    top: { scored: 15, names: ['Anna Martin'] },
  },
  blue: null,
};

const TEAM_BOUT = {
  id: 'm-1',
  status: 'running',
  red_score: 14,
  blue_score: 12,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
};

const SUMMARY: MatchSummary = {
  roundCode: 'LSW-P1-M1',
  matchLabel: 'L1-P1-M01',
  redName: 'Lyon Blades',
  blueName: 'Paris Rapiers',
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

/** One hit, so the bout has a line. */
const HIT: ExchangeRow = {
  id: 'x1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2027-06-21T10:01:00.000Z',
  clockTimeMs: 5_000,
  scoringSide: 'red',
  scoreDelta: 1,
  defenderDelta: null,
  round_number: 1,
};

/** The reads by `fetch`: the bout and its summary; the hits and the cards are empty. */
let bout: Record<string, unknown> = TEAM_BOUT;
const fetchMock = vi.fn((url: string) =>
  Promise.resolve(
    new Response(
      JSON.stringify(url.endsWith('/m-1') ? bout : url.endsWith('/summary') ? SUMMARY : []),
      { status: 200 },
    ),
  ),
);
const scorerReads = () => vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === SCORERS);

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  wire.bindings = [];
  wire.status = null;
  bout = TEAM_BOUT;
  vi.mocked(apiRequest).mockImplementation(async (_api, path) =>
    path === SCORERS ? ({ ok: true, data: ANSWER } as never) : ({ ok: true, data: [] } as never),
  );
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.mocked(apiRequest).mockReset();
  fetchMock.mockClear();
  vi.unstubAllGlobals();
});

const page = () =>
  MatchPage({
    params: Promise.resolve({ eventSlug: 'open-2027', matchId: 'm-1' }),
    searchParams: Promise.resolve({}),
  });

describe('the server read of who scored', () => {
  it('reads it for a bout completed between two teams, with the login, and hands it down', async () => {
    bout = { ...TEAM_BOUT, status: 'completed' };
    const drawn = await page();

    expect(scorerReads()).toEqual([
      [
        'http://api.internal',
        SCORERS,
        { next: { revalidate: 0 }, headers: { cookie: 'sb-access-token=tok' } },
      ],
    ]);
    expect(drawn.props.initialScorers).toEqual(ANSWER);
    expect(drawn.props.eventSlug).toBe('open-2027');
  });

  it.each([
    ['a running team bout', TEAM_BOUT],
    [
      'a completed bout between two Fighters',
      { ...TEAM_BOUT, status: 'completed', red_team_id: null, blue_team_id: null },
    ],
  ])('reads nothing for %s', async (_case, row) => {
    bout = row;
    const drawn = await page();

    expect(scorerReads()).toEqual([]);
    expect(drawn.props.initialScorers).toBeNull();
  });

  it('a failed read hands down nothing, and the page is drawn', async () => {
    bout = { ...TEAM_BOUT, status: 'completed' };
    vi.mocked(apiRequest).mockImplementation(async (_api, path) =>
      path === SCORERS
        ? ({ ok: false, kind: 'network' } as never)
        : ({ ok: true, data: [] } as never),
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const drawn = await page();

    expect(drawn.props.initialScorers).toBeNull();
    expect(logged).toHaveBeenCalledWith('[bout-page] the who-scored read failed', {
      matchId: 'm-1',
      why: 'network',
    });
    logged.mockRestore();
  });
});

describe('a bout that ends while the page is open', () => {
  it('the channel turns it completed: who scored is read once and drawn', async () => {
    await act(async () =>
      root.render(
        <I18nProvider locale="en">
          <MatchLiveView
            matchId="m-1"
            eventSlug="open-2027"
            initialMatch={mapMatchRow(TEAM_BOUT)}
            initialScorers={null}
            initialSummary={SUMMARY}
            initialExchanges={[HIT]}
            initialCorrections={[]}
            initialPenalties={[]}
            initialProtests={[]}
            initialLineups={[]}
            initialHeadToHead={null}
            backHref="/e/open-2027/home"
            backLabelKey="publicApp.tournament.backToEventHome"
            sharePath="/e/open-2027/match/m-1"
          />
        </I18nProvider>,
      ),
    );
    act(() => wire.status?.('SUBSCRIBED'));
    expect(container.textContent).not.toContain('Who scored');

    const matches = wire.bindings.find(({ spec }) => spec['table'] === 'matches');
    const ended = { ...TEAM_BOUT, status: 'completed', red_score: 15 };
    await act(async () => matches?.handler({ new: ended }));
    await act(async () =>
      matches?.handler({ new: { ...ended, ended_at: '2027-06-21T10:05:00Z' } }),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

    expect(scorerReads()).toEqual([['https://api.test', SCORERS, {}]]);
    expect(container.textContent).toContain('Who scored');
    expect(container.querySelector('caption')?.textContent).toBe('Lyon Blades');
    // Under the line, so the score that a replay moves is near its buttons (ruling 1983).
    const headings = [...container.querySelectorAll('h2, svg[role="img"]')];
    expect(headings.map((one) => (one.matches('svg') ? 'the line' : one.textContent))).toEqual([
      'the line',
      'Who scored',
      'Exchange history',
    ]);
  });
});
