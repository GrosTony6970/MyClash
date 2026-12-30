// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { LineupRow } from '@myclash/types/lineups';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import { mapMatchRow, type MatchSummary } from './match-row';
import MatchPage from './(bout)/page';

/**
 * The public live page names who is on the piste for each team (slice 2b, calls 9 and 10). The
 * list is read, never pieced together from a realtime row: that row carries no name. The fallback
 * poll reads it for a team bout only, so a Fighter's bout stays at five requests from a venue's
 * one shared address (`PUBLIC_LIVE_READ_THROTTLE`).
 */
const wire = vi.hoisted(() => ({
  realtimeDisabled: false,
  bindings: [] as Array<{ spec: Record<string, string>; handler: (payload: unknown) => void }>,
  status: null as ((status: string) => void) | null,
  /** Each render's ask of the declared pair's channel: its table, and whether it is on. */
  watched: [] as Array<[string, boolean | undefined]>,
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
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => wire.realtimeDisabled,
  // The declared pair's channel (slice 5, `use-match-orders.ts`): written down; it says nothing.
  useRealtimeWithFallback: (opts: { table: string; enabled?: boolean }) => {
    wire.watched.push([opts.table, opts.enabled]);
    return null;
  },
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

const LINEUPS = '/api/v1/matches/m-1/lineups';

/** Lyon Blades (red) against Paris Rapiers (blue), a team bout running. */
const TEAM_BOUT = {
  id: 'm-1',
  status: 'running',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
};
const FIGHTER_BOUT = {
  id: 'm-1',
  status: 'running',
  red_registration_id: 'reg-ada',
  blue_registration_id: 'reg-mary',
  red_team_id: null,
  blue_team_id: null,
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

const row = (over: Partial<LineupRow>): LineupRow => ({
  id: 'lu-1',
  teamId: 'team-lyon',
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2027-06-21T10:00:00.000Z',
  recordedAt: '2027-06-21T10:00:00.000Z',
  voided: false,
  ...over,
});
const ANNA = row({});
const BEN = row({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben' });
const PARIS_SEAT_3 = row({
  id: 'lu-3',
  teamId: 'team-paris',
  position: 3,
  teamSlotId: null,
  name: null,
});

/** The reads by `fetch`: the bout (`bout`), its summary (`summary`), its hits and its cards. */
let bout: Record<string, unknown> = TEAM_BOUT;
let summary: MatchSummary = SUMMARY;
const answerOf = (url: string) =>
  url.endsWith('/m-1') ? bout : url.endsWith('/summary') ? summary : [];
const fetchMock = vi.fn((url: string) =>
  Promise.resolve(new Response(JSON.stringify(answerOf(url)), { status: 200 })),
);
/** The protests and the line-ups; `lineups` is the line-up list the API answers. */
let lineups: LineupRow[] = [];
function answerApi() {
  vi.mocked(apiRequest).mockImplementation(async (_api, path) =>
    path === LINEUPS ? ({ ok: true, data: lineups } as never) : ({ ok: true, data: [] } as never),
  );
}

const lineupReads = () => vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === LINEUPS);

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  wire.realtimeDisabled = false;
  wire.bindings = [];
  wire.status = null;
  wire.watched = [];
  bout = TEAM_BOUT;
  summary = SUMMARY;
  lineups = [];
  answerApi();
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

async function mount(raw: Record<string, unknown>, initialLineups: LineupRow[]) {
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <MatchLiveView
          matchId="m-1"
          eventSlug="test-event"
          initialMatch={mapMatchRow(raw)}
          initialScorers={null}
          initialSummary={SUMMARY}
          initialExchanges={[]}
          initialCorrections={[]}
          initialPenalties={[]}
          initialProtests={[]}
          initialLineups={initialLineups}
          initialHeadToHead={null}
          backHref="/e/test-event/home"
          backLabelKey="publicApp.tournament.backToEventHome"
          sharePath="/e/test-event/match/m-1"
        />
      </I18nProvider>,
    ),
  );
}

/** Lets the reads a tap or an event started settle. */
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

const onPisteLines = () =>
  [...container.querySelectorAll('[data-testid="on-piste"]')].map((line) => line.textContent);

describe('the server read', () => {
  it('reads the line-ups beside the protests, with the login', async () => {
    lineups = [ANNA];
    const page = await MatchPage({
      params: Promise.resolve({ eventSlug: 'open-2027', matchId: 'm-1' }),
      searchParams: Promise.resolve({}),
    });

    expect(vi.mocked(apiRequest)).toHaveBeenCalledWith('http://api.internal', LINEUPS, {
      next: { revalidate: 0 },
      headers: { cookie: 'sb-access-token=tok' },
    });
    expect(page.props.initialLineups).toEqual([ANNA]);
  });

  it('names who is on under each team: a name, or a number with no named member', async () => {
    await mount(TEAM_BOUT, [ANNA, PARIS_SEAT_3]);
    const text = container.textContent ?? '';

    expect(onPisteLines()).toEqual(['On piste: Anna', 'On piste: Fighter 3']);
    expect(text.indexOf('Lyon Blades')).toBeLessThan(text.indexOf('On piste: Anna'));
    expect(text.indexOf('On piste: Anna')).toBeLessThan(text.indexOf('Paris Rapiers'));
    expect(text).not.toContain('slot-anna');
  });

  it.each(['completed', 'voided'])('a %s bout names nobody on the piste', async (status) => {
    await mount({ ...TEAM_BOUT, status }, [ANNA, PARIS_SEAT_3]);

    expect(onPisteLines()).toEqual([]);
    expect(container.textContent).toContain('Lyon Blades');
  });
});

describe('the live channel', () => {
  it('a line-up event re-reads the list, coalesced; the raw row is never merged', async () => {
    await mount(TEAM_BOUT, [ANNA]);
    act(() => wire.status?.('SUBSCRIBED'));
    const binding = wire.bindings.find(({ spec }) => spec['table'] === 'match_lineups');
    expect(binding?.spec).toEqual({
      event: '*',
      schema: 'public',
      table: 'match_lineups',
      filter: 'match_id=eq.m-1',
    });

    lineups = [ANNA, BEN];
    // Ben's raw row, as the channel pushes it: no name.
    const raw = {
      new: { id: 'lu-2', match_id: 'm-1', team_id: 'team-lyon', turn: 2, position: 2 },
    };
    await act(async () => {
      binding?.handler(raw);
      binding?.handler(raw);
      binding?.handler(raw);
    });
    await settle();

    expect(lineupReads()).toEqual([
      ['https://api.test', LINEUPS],
      ['https://api.test', LINEUPS],
    ]);
    expect(onPisteLines()).toEqual(['On piste: Ben']);
  });

  // Closing D Minor 2: the pad swaps colours, and the bout's row says red is now Paris. The names
  // come from the summary, which the channel does not read: the page named Paris's Fighter under
  // "Lyon Blades". The whole bout is read again, the summary with it.
  const summaries = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/summary'));
  const matchesBinding = () => wire.bindings.find(({ spec }) => spec['table'] === 'matches');

  it('a colour swap re-reads the whole bout, once: each team keeps its name and its Fighter', async () => {
    await mount(TEAM_BOUT, [ANNA, PARIS_SEAT_3]);
    act(() => wire.status?.('SUBSCRIBED'));
    const swapped = { ...TEAM_BOUT, red_team_id: 'team-paris', blue_team_id: 'team-lyon' };
    bout = swapped;
    summary = { ...SUMMARY, redName: 'Paris Rapiers', blueName: 'Lyon Blades' };
    lineups = [ANNA, PARIS_SEAT_3];

    await act(async () => {
      for (let n = 0; n < 3; n += 1) matchesBinding()?.handler({ new: swapped });
    });
    await settle();

    expect(summaries()).toHaveLength(1);
    const text = container.textContent ?? '';
    expect(text.indexOf('Paris Rapiers')).toBeLessThan(text.indexOf('On piste: Fighter 3'));
    expect(text.indexOf('On piste: Fighter 3')).toBeLessThan(text.indexOf('Lyon Blades'));
    expect(text.indexOf('Lyon Blades')).toBeLessThan(text.indexOf('On piste: Anna'));
  });

  it('a row that keeps its sides reads nothing again', async () => {
    await mount(TEAM_BOUT, [ANNA]);
    act(() => wire.status?.('SUBSCRIBED'));

    await act(async () => matchesBinding()?.handler({ new: { ...TEAM_BOUT, status: 'paused' } }));
    await settle();

    expect(summaries()).toEqual([]);
    expect(lineupReads()).toEqual([]);
  });

  it('a hidden bout: the poll alone carries it, and a viewer who may not read it reads []', async () => {
    // Anna from the server read; the poll answers `[]`, and its answer replaces the line.
    await mount({ ...TEAM_BOUT, hiddenFromPublic: true }, [ANNA]);
    act(() => wire.status?.('SUBSCRIBED'));
    await settle();

    expect(lineupReads()).toEqual([['https://api.test', LINEUPS]]);
    expect(onPisteLines()).toEqual([]);
  });
});

describe("the declared pair's channel (slice 5)", () => {
  it('is on for a team bout not over, and off for a bout of Fighters or an ended team bout', async () => {
    const watchedFor = async (raw: Record<string, unknown>) => {
      wire.watched = [];
      act(() => root.unmount());
      root = createRoot(container);
      await mount(raw, []);
      return wire.watched.at(-1);
    };

    expect(await watchedFor(TEAM_BOUT)).toEqual(['match_orders', true]);
    expect(await watchedFor(FIGHTER_BOUT)).toEqual(['match_orders', false]);
    expect(await watchedFor({ ...TEAM_BOUT, status: 'completed' })).toEqual([
      'match_orders',
      false,
    ]);
  });
});

describe('the fallback poll', () => {
  const polled = () => [
    ...fetchMock.mock.calls.map(([url]) => url),
    ...vi.mocked(apiRequest).mock.calls.map(([api, path]) => `${api}${path}`),
  ];

  it('re-reads the line-ups on a team bout', async () => {
    wire.realtimeDisabled = true;
    lineups = [BEN];
    await mount(TEAM_BOUT, [ANNA]);
    await settle();

    expect(polled()).toEqual([
      'https://api.test/api/v1/matches/m-1',
      'https://api.test/api/v1/matches/m-1/exchanges',
      'https://api.test/api/v1/matches/m-1/penalties',
      'https://api.test/api/v1/matches/m-1/score-corrections',
      'https://api.test/api/v1/matches/m-1/protests',
      'https://api.test/api/v1/matches/m-1/lineups',
    ]);
    expect(onPisteLines()).toEqual(['On piste: Ben']);
  });

  it('stays at five requests on a Fighter bout: no line-up read', async () => {
    wire.realtimeDisabled = true;
    bout = FIGHTER_BOUT;
    await mount(FIGHTER_BOUT, []);
    await settle();

    expect(polled()).toEqual([
      'https://api.test/api/v1/matches/m-1',
      'https://api.test/api/v1/matches/m-1/exchanges',
      'https://api.test/api/v1/matches/m-1/penalties',
      'https://api.test/api/v1/matches/m-1/score-corrections',
      'https://api.test/api/v1/matches/m-1/protests',
    ]);
  });
});
