/**
 * When each Tournament of a League was last counted (migration 0367): one date per link.
 *
 * The stories. Marie links a Tournament that is still being fought and presses "Recompute": there is
 * nothing to count yet, no row is written, and the badge still said "Never computed". And: a League
 * links the Longsword of Event A and the Rapier of Event B, which finished and was never counted.
 * Event A completes, only the Longsword is counted, and the badge must not say "Up to date". And: the
 * Longsword is still a draft at the recompute, which gives it nothing (ruling 178). It is published
 * later, no bout changes, and the badge must name it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { LeaguesService } from './leagues.service';

const BEGAN = '2026-08-01T12:00:00.000Z';
const config = { scoringSystem: 'ffamhe_tf_2026', rankingDimensions: 'weapon', tieBreakers: [] };
const LEAGUE = { id: 'L1', scoring_config: {}, finalized_at: null };

/** An approved link of L1. */
const link = (tournamentId: string, name: string, computedAt: string | null, leagueId = 'L1') => ({
  ...{ id: `link-${tournamentId}`, league_id: leagueId, tournament_id: tournamentId },
  ...{ status: 'approved', league_groups: null, computed_at: computedAt },
  leagues: { ...LEAGUE, id: leagueId },
  tournaments: {
    ...{ id: tournamentId, name, event_id: 'e1', status: 'running' },
    events: { organization_id: 'org-1', event_kind: 'standard', status: 'published' },
  },
});

const EVENT = { organization_id: 'org-1', event_kind: 'standard', status: 'published' };

const tournament = (id: string, eventId: string) => ({
  ...{ id, event_id: eventId, weapon: 'Longsword', status: 'running', entrant_kind: 'individual' },
  events: EVENT,
});

/** What feeds no League: `[what, its own fields, its Event's]`. */
const FEEDS_NOTHING = [
  ['a draft Tournament', { status: 'draft' }, {}],
  ['a Tournament of a draft Event', {}, { status: 'draft' }],
  ['a Tournament of a test Event', {}, { event_kind: 'test' }],
  ['a Tournament of a club Event', {}, { event_kind: 'club' }],
] as const;

/** T1 of Event A (`e1`) and T2 of Event B (`e2`), both linked; their last bouts moved on 30 July. */
const tables = (links: Array<ReturnType<typeof link>>): Record<string, TableSeed> => ({
  leagues: { rows: [LEAGUE] },
  league_tournament_links: { rows: links },
  tournaments: { rows: [tournament('t1', 'e1'), tournament('t2', 'e2')] },
  league_tournament_results: { rows: [] },
  league_organization_roles: { rows: [] },
  matches: {
    rows: ['t1', 't2'].map((id) => ({
      updated_at: '2026-07-30T09:00:00Z',
      phases: { tournament_id: id },
    })),
  },
});

const BOTH = [link('t1', 'Longsword', null), link('t2', 'Rapier', null)];

function world(
  links: Array<ReturnType<typeof link>> = BOTH,
  over: Record<string, TableSeed> = {},
  ranked: { error: unknown } = { error: null },
) {
  const db = mockSupabase(
    { ...tables(links), ...over },
    {
      replace_league_tournament_results: () => ({ data: null, error: null }),
      replace_league_rankings: () => ({ data: null, error: ranked.error as never }),
    },
  );
  const placement = {
    // Not decided, and the read takes a minute.
    getTournamentPlacements: vi.fn(async () => {
      vi.advanceTimersByTime(60_000);
      return { decided: false, byEntrantId: new Map(), ordered: [] };
    }),
  };
  const scoring = { resolveConfig: async () => config, computeRankingsFromContributions: () => [] };
  const orgs = { assertOrgRole: async () => undefined };
  const service = new LeaguesService(
    db as never,
    orgs as never,
    scoring as never,
    placement as never,
  );
  // Who may do it is another test's story.
  Object.assign(service, { assertCanManageLeague: async () => undefined });
  /** Each write of a date: what, and the rows it is held to. */
  const dates = () =>
    writesTo(db, 'league_tournament_links').map(({ row, filters }) => [
      row,
      filters.map(({ method, args }) => [method, ...args]),
    ]);
  return { db, service, dates };
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(BEGAN) });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a recompute dates the links it counted, by when it began', () => {
  /** A link that left while the recompute ran is not dated: its results went with it. */
  const write = (computedAt: string | null, leagueId: string, tournamentIds: string[]) => [
    { computed_at: computedAt },
    [
      ['eq', 'league_id', leagueId],
      ['in', 'tournament_id', tournamentIds],
      ['eq', 'status', 'approved'],
    ],
  ];
  const held = (leagueId: string, ...tournamentIds: string[]) =>
    write(BEGAN, leagueId, tournamentIds);

  it('the Recompute button: every link, with nothing decided to count', async () => {
    const { service, dates } = world();
    await service.recomputeLeagueRankings('L1', 'marie');
    expect(dates()).toEqual([held('L1', 't1', 't2')]);
  });

  it("an Event that completes: its own Tournaments' links, in each League", async () => {
    const { service, dates } = world([...BOTH, link('t1', 'Longsword', null, 'L2')]);
    await service.recomputeForEvent('e1');
    expect(dates()).toEqual([held('L1', 't1'), held('L2', 't1')]);
  });

  it.each(FEEDS_NOTHING)('takes the date off %s: its points just went', async (_, own, event) => {
    const hidden = { ...tournament('t1', 'e1'), ...own, events: { ...EVENT, ...event } };
    const tournaments = { rows: [hidden, tournament('t2', 'e2'), tournament('t3', 'e1')] };
    const links = [
      ...[link('t1', 'Longsword', BEGAN), link('t2', 'Rapier', null)],
      link('t3', 'Sabre', null),
    ];
    const byButton = world(links, { tournaments });
    await byButton.service.recomputeLeagueRankings('L1', 'marie');
    expect(byButton.dates()).toEqual([held('L1', 't2', 't3'), write(null, 'L1', ['t1'])]);

    // The same when Event A completes, beside another Tournament of it.
    const byEvent = world(links, { tournaments });
    vi.setSystemTime(new Date(BEGAN));
    await byEvent.service.recomputeForEvent('e1');
    expect(byEvent.dates()).toEqual([held('L1', 't3'), write(null, 'L1', ['t1'])]);
  });

  it('dates nothing when the ranking fails: the table does not hold the points yet', async () => {
    const { service, dates } = world(BOTH, {}, { error: { message: 'boom' } });
    await expect(service.recomputeLeagueRankings('L1', 'marie')).rejects.toThrow();
    await expect(service.recomputeForEvent('e1')).rejects.toThrow();
    expect(dates()).toEqual([]);
  });

  it('a ranking made again without scoring leaves the dates alone', async () => {
    const { db, service, dates } = world();
    await service.rerankAfterDelete(['L1'], 'the Event e9');
    expect(db.rpc).toHaveBeenCalledWith('replace_league_rankings', expect.anything());
    expect(dates()).toEqual([]);
  });
});

describe('a link that leaves loses its date with its points', () => {
  // Approved again later, it would read as counted, and its points are gone.
  it.each([
    [
      'the League removes it',
      (s: LeaguesService) => s.reviewTournamentLink('link-t1', { status: 'removed' }, 'marie'),
    ],
    [
      'the club withdraws it',
      (s: LeaguesService) => s.selfDetachTournamentLink('e1', 'link-t1', 'paul'),
    ],
  ])('%s', async (_, leave) => {
    const { service, dates } = world([link('t1', 'Longsword', BEGAN)]);
    await leave(service);
    expect(dates()).toEqual([
      [
        expect.objectContaining({ status: 'removed', computed_at: null }),
        [['eq', 'id', 'link-t1']],
      ],
    ]);
  });

  it('a link that only changes its group, or is approved, keeps the date it has', async () => {
    const { service, dates } = world([link('t1', 'Longsword', BEGAN)]);
    await service.reviewTournamentLink('link-t1', { groupId: null }, 'marie');
    await service.reviewTournamentLink('link-t1', { status: 'approved' }, 'marie');
    expect(dates()).toHaveLength(2);
    for (const [row] of dates()) expect(row).not.toHaveProperty('computed_at');
  });
});

describe('the badge', () => {
  it('is "out of date", and names the Tournament of another Event nobody counted', async () => {
    const { db, service } = world([link('t1', 'Longsword', BEGAN), link('t2', 'Rapier', null)]);
    expect(await service.getFreshness('L1', 'marie')).toEqual({
      ...{ state: 'stale', computedAt: BEGAN, staleTournamentNames: ['Rapier'] },
    });
    // The double answers every column it holds: the select says which are asked for.
    expect(selectsFor(db.from, 'league_tournament_links')).toEqual([
      'tournament_id, computed_at, tournaments(name, status, events(status, event_kind))',
    ]);
    expect(filtersFor(db.from, 'league_tournament_links', 'eq')).toEqual([
      ['league_id', 'L1'],
      ['status', 'approved'],
    ]);
    expect(queriedTables(db.from)).not.toContain('league_rankings');
  });

  it('is "up to date" after a recompute that found nothing to count', async () => {
    const { service } = world([link('t1', 'Longsword', BEGAN), link('t2', 'Rapier', BEGAN)]);
    expect(await service.getFreshness('L1', 'marie')).toEqual({
      ...{ state: 'fresh', computedAt: BEGAN, staleTournamentNames: [] },
    });
  });

  it.each(FEEDS_NOTHING)('leaves out %s, and names it once it can count', async (_, own, event) => {
    const rapier = link('t2', 'Rapier', null);
    const { tournaments: shown } = rapier;
    const hidden = {
      ...rapier,
      tournaments: { ...shown, ...own, events: { ...shown.events, ...event } },
    };
    const before = world([link('t1', 'Longsword', BEGAN), hidden as typeof rapier]);
    expect(await before.service.getFreshness('L1', 'marie')).toMatchObject({ state: 'fresh' });
    // Published: no bout changed.
    const after = world([link('t1', 'Longsword', BEGAN), rapier]);
    expect(await after.service.getFreshness('L1', 'marie')).toMatchObject({
      ...{ state: 'stale', staleTournamentNames: ['Rapier'] },
    });
    // The only one linked: as with none, there is nothing to recompute.
    const alone = world([hidden as typeof rapier]);
    expect(await alone.service.getFreshness('L1', 'marie')).toEqual({
      ...{ state: 'fresh', computedAt: null, staleTournamentNames: [] },
    });
  });

  it('is "never computed" until the first one', async () => {
    const { service } = world();
    expect(await service.getFreshness('L1', 'marie')).toMatchObject({ state: 'never_computed' });
  });

  it.each(['leagues', 'league_tournament_links', 'matches'])(
    'is a fault, never a state, when %s cannot be read',
    async (table) => {
      const failed = { [table]: { data: null, error: { message: 'boom' } } };
      const { service } = world([link('t1', 'Longsword', BEGAN)], failed);
      await expect(service.getFreshness('L1', 'marie')).rejects.toThrow(`the read of ${table}`);
    },
  );
});
