import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  filtersFor,
  mockSupabase as sharedMockSupabase,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { computeFinalRanking, type FinalRankingEntry } from '@myclash/types';
import type { BracketSideWire, BracketSlotWire } from '@myclash/types/bracket-side';
import { EventStatsService } from './event-stats.service';

// ── Supabase mock: a universal thenable chain, keyed by table name so tests are
// order-independent (adding a query elsewhere can't desync a fixed once-queue). ─
const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock } };

type Result = { data: unknown; error: unknown };

function makeChain(result: Result) {
  // Thenable so `await chain` works; methods return the chain; maybeSingle/single
  // resolve the same result so a single factory serves awaited + single queries.
  const chain = Object.assign(Promise.resolve(result)) as Promise<Result> & Record<string, unknown>;
  for (const k of ['select', 'eq', 'in', 'is', 'not', 'order', 'gt', 'limit']) {
    chain[k] = vi.fn().mockReturnValue(chain);
  }
  chain['maybeSingle'] = vi.fn().mockResolvedValue(result);
  chain['single'] = vi.fn().mockResolvedValue(result);
  return chain;
}

function setupTables(byTable: Record<string, Result>) {
  fromMock.mockImplementation((table: string) =>
    makeChain(byTable[table] ?? { data: [], error: null }),
  );
}

// ── Collaborator mocks ──
function makeOrgs(reject = false) {
  return {
    assertOrgRole: reject
      ? vi.fn().mockRejectedValue(new ForbiddenException('nope'))
      : vi.fn().mockResolvedValue(undefined),
  };
}

const duty = (id: string, person: string, role: string, on: Record<string, string>) => ({
  id,
  event_id: 'e1',
  person_id: person,
  role,
  scope_type: 'pool_id' in on ? 'pool' : 'match',
  pool_id: null,
  match_id: null,
  lice_id: null,
  ...on,
});

const overview = (o: Partial<Record<string, unknown>> = {}) => ({
  tournamentId: 't',
  participantCount: 0,
  matchCount: 0,
  exchangeCount: 0,
  cleanCount: 0,
  afterblowCount: 0,
  doublesCount: 0,
  doublesPercent: 0,
  clubCount: 0,
  topFighters: [],
  ...o,
});

/** The one owner of the final places: its podium is the statistics' (Task 4). */
function placementOf(rankingByTournament: Record<string, FinalRankingEntry[]> = {}) {
  return {
    getFinalRanking: vi.fn(async (id: string) => {
      const entries = rankingByTournament[id] ?? [];
      return { decided: entries.length > 0, source: 'bracket', entries };
    }),
  };
}

function makeService(opts: {
  supabase?: unknown;
  orgs?: ReturnType<typeof makeOrgs>;
  overviewByTournament?: Record<string, ReturnType<typeof overview>>;
  completedByTournament?: Record<string, number>;
  /** The final ranking the placement service answers, by Tournament id. */
  rankingByTournament?: Record<string, FinalRankingEntry[]>;
  uniqueCounts?: { uniqueFighters: number; uniqueReferees: number };
  targetRowsByTournament?: Record<string, unknown[]>;
}) {
  const orgs = opts.orgs ?? makeOrgs();
  const events = {
    getEventUniqueParticipantCounts: vi.fn(
      async () => opts.uniqueCounts ?? { uniqueFighters: 0, uniqueReferees: 0 },
    ),
  };
  const stats = {
    getTournamentOverview: vi.fn(
      async (id: string) => opts.overviewByTournament?.[id] ?? overview(),
    ),
    countCompletedMatches: vi.fn(async (id: string) => opts.completedByTournament?.[id] ?? 0),
    getFighterStats: vi.fn(async () => []),
    getTargetValueRows: vi.fn(async (id: string) => opts.targetRowsByTournament?.[id] ?? []),
  };
  const poolStandings = {
    getPoolStandings: vi.fn(async () => ({
      rulesetCode: 'TF_v1',
      rulesetVersion: '1.0.0',
      columns: [],
      rows: [],
    })),
  };
  const placement = placementOf(opts.rankingByTournament);
  const service = new EventStatsService(
    (opts.supabase ?? mockSupabase) as never,
    orgs as never,
    events as never,
    stats as never,
    poolStandings as never,
    placement as never,
  );
  return { service, orgs, events, stats, poolStandings, placement };
}

describe('EventStatsService', () => {
  beforeEach(() => {
    fromMock.mockReset();
  });

  it('rolls up event doubles% as a WEIGHTED ratio (Σdoubles/Σexchanges), not a mean of percentages', async () => {
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: {
        data: [
          {
            id: 't1',
            slug: 't1s',
            name: 'Longsword',
            weapon: 'longsword',
            color: null,
            status: 'completed',
          },
          {
            id: 't2',
            slug: 't2s',
            name: 'Rapier',
            weapon: 'rapier',
            color: null,
            status: 'completed',
          },
        ],
        error: null,
      },
      referee_assignments: { data: [], error: null },
      persons: { data: [{ club_id: 'c1' }, { club_id: 'c2' }, { club_id: 'c1' }], error: null },
    });
    const { service, orgs } = makeService({
      overviewByTournament: {
        t1: overview({
          matchCount: 10,
          exchangeCount: 100,
          cleanCount: 70,
          afterblowCount: 20,
          doublesCount: 8,
          doublesPercent: 8,
          clubCount: 5,
          participantCount: 22,
        }),
        t2: overview({
          matchCount: 5,
          exchangeCount: 50,
          doublesCount: 7,
          doublesPercent: 14,
          clubCount: 3,
          participantCount: 12,
        }),
      },
      completedByTournament: { t1: 8, t2: 5 },
      uniqueCounts: { uniqueFighters: 28, uniqueReferees: 6 },
    });

    const res = await service.getEventStatistics('e1', 'user-1');

    // Org guard enforced with scorekeeper role.
    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'scorekeeper');
    // Weighted: 15 doubles / 150 exchanges = 10% (NOT mean(8,14)=11%).
    expect(res.event.doublesPercent).toBe(10);
    expect(res.event.exchangeCount).toBe(150);
    expect(res.tournaments[0]).toMatchObject({ cleanCount: 70, afterblowCount: 20 });
    expect(res.event.doublesCount).toBe(15);
    // Completion: 13 completed / 15 total = 87%.
    expect(res.event.matchCount).toBe(15);
    expect(res.event.completedMatchCount).toBe(13);
    expect(res.event.completionPercent).toBe(87);
    // Participants are the entries of each tournament, summed.
    expect(res.event.participantCount).toBe(34);
    expect(res.event.tournamentCount).toBe(2);
    // Distinct event clubs from persons.club_id union.
    expect(res.event.clubCount).toBe(2);
    // Distinct-people headcounts come from the shared EventsService method.
    expect(res.event.uniqueFighters).toBe(28);
    expect(res.event.uniqueReferees).toBe(6);
    // Per-tournament completion propagates.
    expect(res.tournaments[0]).toMatchObject({
      id: 't1',
      completedMatchCount: 8,
      completionPercent: 80,
    });
  });

  // The public page says 0 of everything for a draft: the organiser's figures never came from it.
  it('counts a draft tournament as any other, its podium too', async () => {
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: {
        data: [{ id: 't1', slug: 't1s', name: 'Open', weapon: null, color: null, status: 'draft' }],
        error: null,
      },
      referee_assignments: { data: [], error: null },
    });
    const place = (n: number, fighterName: string) =>
      ({ place: n, fighterName, clubAbbrev: null }) as FinalRankingEntry;
    const { service } = makeService({
      overviewByTournament: { t1: overview({ matchCount: 38, participantCount: 12 }) },
      completedByTournament: { t1: 38 },
      rankingByTournament: { t1: [place(1, 'Ann'), place(2, 'Bob')] },
    });

    const res = await service.getEventStatistics('e1', 'user-1');

    expect(res.event).toMatchObject({ participantCount: 12, completionPercent: 100 });
    expect(res.tournaments[0]?.podium.map((p) => p.fighterName)).toEqual(['Ann', 'Bob']);
  });

  it("names a team bracket's podium by team, the final won on a forfeit with the lower score", async () => {
    // Lyon Blades led the final 5-3 and forfeited: Rome Guard is the recorded winner. A team side
    // has no Registration, so only the side keys of the public bracket read can rank it.
    const team = (sideId: string, name: string): BracketSideWire => ({
      sideId,
      kind: 'team',
      registrationId: null,
      teamId: sideId,
      name,
      clubAbbrev: null,
      colour: 'green',
    });
    const final: BracketSlotWire = {
      id: 's-final',
      round: 1,
      position: 1,
      status: 'completed',
      matchId: 'm-final',
      redFighterName: 'Lyon Blades',
      blueFighterName: 'Rome Guard',
      redClubAbbrev: null,
      blueClubAbbrev: null,
      redScore: 5,
      blueScore: 3,
      redRegistrationId: null,
      blueRegistrationId: null,
      winnerRegistrationId: null,
      redSideId: 'team-lyon',
      blueSideId: 'team-rome',
      winnerSideId: 'team-rome',
      red: team('team-lyon', 'Lyon Blades'),
      blue: team('team-rome', 'Rome Guard'),
      source_a_ref: 'seed 1',
      source_b_ref: 'seed 2',
      liceName: null,
      referees: [],
      redRoundWins: 0,
      blueRoundWins: 0,
      duels: false,
      currentRound: 1,
      duelCount: null,
    };
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: {
        data: [
          { id: 't1', slug: 't1s', name: 'Teams', weapon: null, color: null, status: 'completed' },
        ],
        error: null,
      },
      referee_assignments: { data: [], error: null },
    });
    // The final ranking of that bracket, as the placement service makes it.
    const { service } = makeService({
      rankingByTournament: { t1: computeFinalRanking([final], [], null) },
    });

    const res = await service.getEventStatistics('e1', 'user-1');

    expect(res.tournaments[0]?.podium).toEqual([
      { place: 1, fighterName: 'Rome Guard', club: null },
      { place: 2, fighterName: 'Lyon Blades', club: null },
    ]);
  });

  it('rejects a caller lacking the org role (403 propagates from assertOrgRole)', async () => {
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
    });
    const { service } = makeService({ orgs: makeOrgs(true) });
    await expect(service.getEventStatistics('e1', 'intruder')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('404s tournament detail when the tournament is not in the event', async () => {
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: { data: null, error: null }, // assertTournamentInEvent → maybeSingle null
    });
    const { service } = makeService({});
    await expect(service.getTournamentDetail('e1', 't-orphan', 'user-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  // Jane directs the whole Pool; Max took no bout from her: he assesses one. Zoe directed the one
  // bout Jane gave her.
  it('aggregates event-wide referee workload (matches, roles, cards, protests) per referee', async () => {
    const db = sharedMockSupabase({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: {
        data: [
          {
            id: 't1',
            slug: 't1s',
            name: 'Longsword',
            weapon: 'longsword',
            color: null,
            status: 'completed',
          },
        ],
        error: null,
      },
      referee_assignments: {
        rows: [
          duty('d1', 'ref-1', 'arbitre_declarant', { pool_id: 'pool-1' }),
          duty('d2', 'ref-2', 'arbitre_assesseur', { match_id: 'm2' }),
          duty('d3', 'ref-3', 'arbitre_declarant', { match_id: 'm4' }),
          { ...duty('d4', 'ref-9', 'arbitre_declarant', { match_id: 'm1' }), event_id: 'e2' },
        ],
      },
      matches: {
        rows: [
          { id: 'm1', status: 'completed', duration_active_ms: 60000 },
          { id: 'm2', status: 'completed', duration_active_ms: 120000 },
          { id: 'm3', status: 'running', duration_active_ms: null }, // not completed → excluded
          { id: 'm4', status: 'completed', duration_active_ms: 30000 },
        ].map((bout) => ({ ...bout, pool_id: 'pool-1', lice_id: null })),
      },
      match_penalties: { data: [{ match_id: 'm1', card: 'yellow', voided: false }], error: null },
      // Canned: the double answers these whatever the read filters on, so the voided filter is
      // asserted on the read itself below.
      match_protests: {
        data: [
          { match_id: 'm1', voided: false },
          { match_id: 'm1', voided: false },
          { match_id: 'm2', voided: false },
          { match_id: 'm3', voided: false }, // m3 is still running → excluded
        ],
        error: null,
      },
      global_persons: {
        data: [
          { id: 'ref-1', given_name: 'Jane', family_name: 'Doe' },
          { id: 'ref-2', given_name: 'Max', family_name: 'Roe' },
          { id: 'ref-3', given_name: 'Zoe', family_name: 'Lin' },
        ],
        error: null,
      },
      persons: { data: [], error: null },
    });
    const { service } = makeService({
      supabase: db,
      overviewByTournament: { t1: overview({ matchCount: 3, exchangeCount: 10, doublesCount: 1 }) },
    });

    const res = await service.getEventStatistics('e1', 'user-1');

    expect(res.referees.map((r) => [r.name, r.matchesReffed])).toEqual([
      ['Jane Doe', 2],
      ['Max Roe', 1],
      ['Zoe Lin', 1],
    ]);
    const jane = res.referees.find((r) => r.personId === 'ref-1')!;
    expect(jane.name).toBe('Jane Doe');
    expect(jane.matchesReffed).toBe(2); // m1 + m2 (m3 running excluded)
    expect(jane.roles.arbitre_declarant).toBe(2);
    expect(jane.cards.yellow).toBe(1); // declarant on m1
    expect(jane.averageRefereeTimeMs).toBe(90000); // (60000 + 120000) / 2
    const max = res.referees.find((r) => r.personId === 'ref-2')!;
    expect(jane.averageTimeMsByRole).toMatchObject({ arbitre_declarant: 90000, arbitre_table: 0 });
    expect(max.averageTimeMsByRole.arbitre_assesseur).toBe(120000);
    // Declarant on m1 (2) and m2 (1); m3 is not completed.
    expect(jane.protests).toBe(3);
    // Max assessed m2: a protest counts for the declarant only.
    expect(res.referees.find((r) => r.personId === 'ref-2')!.protests).toBe(0);
    // Sorted by matchesReffed desc — Jane (2) before Max (1).
    expect(res.referees[0]!.personId).toBe('ref-1');
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(
      new Set(['id, pool_id, lice_id, duration_active_ms']),
    );
    expect(filtersFor(db.from, 'matches', 'eq')[0]).toEqual(['status', 'completed']);
    expect(filtersFor(db.from, 'referee_assignments', 'in')[0]).toEqual(['event_id', ['e1']]);
    // The read: the Event's Tournaments, voided protests left out.
    expect(selectsFor(db.from, 'match_protests')).toEqual(['match_id, voided']);
    expect(filtersFor(db.from, 'match_protests', 'in')).toEqual([['tournament_id', ['t1']]]);
    expect(filtersFor(db.from, 'match_protests', 'eq')).toEqual([['voided', false]]);
  });

  it('builds a per-weapon breakdown (deep-target hunters + point distribution) grouped by weapon', async () => {
    setupTables({
      events: {
        data: { id: 'e1', organization_id: 'org-1', slug: 'evt', name: 'Evt' },
        error: null,
      },
      tournaments: {
        data: [
          {
            id: 't1',
            slug: 't1s',
            name: 'Longsword',
            weapon: 'longsword',
            color: null,
            status: 'completed',
          },
          {
            id: 't2',
            slug: 't2s',
            name: 'Rapier',
            weapon: 'rapier',
            color: null,
            status: 'completed',
          },
          // No weapon declared. Groups under the NULL_KEY sentinel rather than
          // colliding with a real weapon, and sorts last.
          { id: 't3', slug: 't3s', name: 'Open', weapon: null, color: null, status: 'completed' },
        ],
        error: null,
      },
      referee_assignments: { data: [], error: null },
      persons: { data: [], error: null },
    });
    const tv = (o: Record<string, unknown>) => ({
      registrationId: 'r',
      personId: 'p',
      givenName: 'A',
      familyName: 'B',
      clubName: null,
      pointValue: 1,
      cleanHits: 1,
      ...o,
    });
    const { service } = makeService({
      targetRowsByTournament: {
        t1: [
          tv({ personId: 'p1', pointValue: 2, cleanHits: 5 }),
          tv({ personId: 'p2', pointValue: 2, cleanHits: 3 }),
          tv({ personId: 'p1', pointValue: 1, cleanHits: 4 }),
        ],
        t2: [
          tv({ personId: 'p3', pointValue: 3, cleanHits: 6 }),
          tv({ personId: 'p3', pointValue: 1, cleanHits: 2 }),
        ],
        t3: [tv({ personId: 'p4', pointValue: 1, cleanHits: 7 })],
      },
    });

    const res = await service.getEventStatistics('e1', 'user-1');

    // Three groups, sorted by weapon name asc with the weapon-less one last.
    expect(res.weaponBreakdown.map((w) => w.weapon)).toEqual(['longsword', 'rapier', null]);
    // The sentinel groups the rows; it must never surface as a weapon name.
    expect(res.weaponBreakdown[2]!.hunters.map((h) => h.personId)).toEqual(['p4']);

    const [longsword, rapier] = res.weaponBreakdown;
    // Longsword: deep target = 2; distribution sorted asc; hunters at value 2.
    expect(longsword!.maxValue).toBe(2);
    expect(longsword!.distribution).toEqual([
      { value: 1, cleanHits: 4 },
      { value: 2, cleanHits: 8 },
    ]);
    expect(longsword!.hunters.map((h) => h.personId)).toEqual(['p1', 'p2']);
    // Rapier: ruleset-aware deep target = 3 (not hardcoded to 2).
    expect(rapier!.maxValue).toBe(3);
    expect(rapier!.hunters[0]).toMatchObject({ personId: 'p3', cleanHits: 6 });
  });
});
