import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { MatchesTab } from './MatchesTab';

/**
 * The bouts tab of a team Pool fought as a series of duels (slice 6 plan, call 37, correction 17;
 * B10c). Lyon Blades lead Paris Rapiers 1 duel to 0; duel 2 ends for Lyon too and the bout
 * completes, its row's score the last duel's. The tab prints the duels won, 2 – 0, from the row's
 * own `red_round_wins` as the realtime row brings it, and keeps the duel flag of its full read (a
 * raw row has none). An individual best-of keeps its last round's points (the anti-goal).
 */
const opened = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: opened.push }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
/** The realtime channel's handler, kept so a test can land a row change. */
const channel: { onEvent?: (payload: { new: unknown }) => void } = {};
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (options: { onEvent: (payload: { new: unknown }) => void }) => {
    channel.onEvent = options.onEvent;
  },
}));
vi.mock('./build-scoring-href', () => ({
  buildMatchScoringHref: () => '#scoring',
  STAFF_APP_PREFIX: '',
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** One bout as `listPoolsWithMatches` maps it, with its board fields (B10b). */
const DUEL_BOUT = {
  id: 'M1',
  pool_id: 'pool-1',
  round_number: 1,
  red_registration_id: null,
  blue_registration_id: null,
  red_name: 'Lyon Blades',
  red_club_abbrev: null,
  blue_name: 'Paris Rapiers',
  blue_club_abbrev: null,
  red_score: 4,
  blue_score: 2,
  red_round_wins: 1,
  blue_round_wins: 0,
  duels: true,
  winner_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  winner_team_id: null,
  red_team_color: 'red',
  blue_team_color: 'blue',
  status: 'running',
  lice_id: null,
  lice_name: null,
  lice_number: null,
  scheduled_at: null,
  match_number_label: 'M1',
  referees: [],
  roundCode: 'LSW-P1-M1',
};

const readsOf = (bout: object) => ({
  '/api/v1/tournaments/t-1/pools-with-matches': [
    { poolId: 'pool-1', poolName: 'Pool A', referees: [], liceNames: [], matches: [bout] },
  ],
  '/api/v1/tournaments/t-1': {},
  '/api/v1/events/ev1/lices': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/tournaments/t-1/pool-match-role-config': { roles: [] },
});

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(bout: object) {
  page = await openEventPage(
    <MatchesTab
      tournamentId="t-1"
      poolPhaseId="phase-1"
      slug="org"
      eventId="ev1"
      isReadOnly={false}
    />,
    readsOf(bout),
  );
}

/** The bout's two score cells, red then blue. */
const scores = () =>
  [...document.body.querySelectorAll('tbody td.text-center.font-mono')].map((td) => td.textContent);

/** The raw `matches` row of the change: the database's columns, no duel flag. */
const ROW_CHANGE = {
  id: 'M1',
  status: 'completed',
  red_score: 0,
  blue_score: 0,
  red_round_wins: 2,
  blue_round_wins: 0,
  winner_registration_id: null,
  winner_team_id: 'team-lyon',
};

describe('the bouts tab of a Pool of duels', () => {
  it('a completed duel bout, changed by realtime, prints its duels won', async () => {
    await open(DUEL_BOUT);
    act(() => channel.onEvent!({ new: ROW_CHANGE }));
    expect(scores()).toEqual(['2', '0']);
  });

  it('an individual best-of keeps its last round (the anti-goal)', async () => {
    await open({ ...DUEL_BOUT, duels: false, status: 'completed', red_score: 5, blue_score: 3 });
    expect(scores()).toEqual(['5', '3']);
  });
});

/** UX U11: the row opens the bout's page, where a hit is voided; the pad has its own button. */
describe('a row of the bouts tab', () => {
  const row = () => document.body.querySelector<HTMLElement>('tbody tr')!;
  const key = (target: Element, name: string) =>
    act(
      () => void target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })),
    );

  it('opens the bout by a click and by Enter, and "Score" opens the pad', async () => {
    opened.push.mockClear();
    await open(DUEL_BOUT);
    act(() => row().click());
    key(row(), 'Enter');
    expect(opened.push.mock.calls).toEqual([
      ['/org/org/events/ev1/matches/M1'],
      ['/org/org/events/ev1/matches/M1'],
    ]);
    const score = [...row().querySelectorAll('a')].find((a) => a.textContent === 'Score')!;
    expect(score.getAttribute('href')).toBe('#scoring');
    act(() => score.click());
    expect(opened.push).toHaveBeenCalledTimes(2);
  });

  it('leaves a key pressed on a picker of the row to the picker', async () => {
    opened.push.mockClear();
    await open(DUEL_BOUT);
    key(row().querySelector('select')!, 'Enter');
    expect(opened.push).not.toHaveBeenCalled();
  });
});
