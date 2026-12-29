import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeFinalRanking, type PoolEntry } from '@myclash/types';
import { PeopleContextService } from './people-context.service';

type MockResult = { data: unknown; error: unknown };

function makeChain(result: MockResult) {
  const chain: Record<string, unknown> = {
    then: (resolve: (v: MockResult) => unknown) => Promise.resolve(result).then(resolve),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  for (const key of ['select', 'eq', 'neq', 'in', 'is', 'or', 'order', 'gt', 'limit', 'not']) {
    chain[key] = vi.fn(() => chain);
  }
  return chain;
}

/** Table-keyed FIFO queue: each from(table) shifts the next queued result. */
function makeSupabase() {
  const queues = new Map<string, MockResult[]>();
  const supabase = {
    service: {
      from: vi.fn((table: string) => {
        const next = (queues.get(table) ?? []).shift() ?? { data: null, error: null };
        return makeChain(next);
      }),
    },
  };
  const queue = (table: string, result: MockResult) => {
    if (!queues.has(table)) queues.set(table, []);
    queues.get(table)!.push(result);
  };
  return { supabase, queue };
}

/** The first projection read from `table`, its layout whitespace collapsed. */
function selectOf(supabase: ReturnType<typeof makeSupabase>['supabase'], table: string): string {
  const at = supabase.service.from.mock.calls.findIndex(([name]) => name === table);
  const chain = supabase.service.from.mock.results[at]?.value as {
    select: ReturnType<typeof vi.fn>;
  };
  return String(chain.select.mock.calls[0]?.[0] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

const duty = (id: string, role: string, matchId: string) => ({
  id,
  person_id: 'gp-4',
  scope_type: 'match',
  role,
  match_id: matchId,
  pool_id: null,
  lice_id: null,
});

/** A PhasesService double whose bracket has no slots (final rank stays null). */
function noBracket() {
  return { getTournamentBracket: vi.fn().mockResolvedValue({ slots: [] }) };
}

type StandingsDouble = { getPoolStandings: (...args: unknown[]) => Promise<unknown> };
type BracketDouble = ReturnType<typeof noBracket>;

/**
 * The service over the tests' doubles. The live rank is the overall table a reader is shown (the
 * rounds service); the final place is the placement service's, made here as it makes it: the
 * bracket's final ranking over the standings, nothing until it is decided.
 */
function serviceOf(
  supabase: unknown,
  poolStandings: StandingsDouble,
  bracket: BracketDouble,
  follows: unknown,
) {
  const rounds = {
    overallTable: (id: string) => poolStandings.getPoolStandings(id, 'overall', 'shown'),
  };
  const placement = {
    getTournamentPlacements: async (id: string) => {
      const table = (await poolStandings.getPoolStandings(id, 'overall', 'shown')) as {
        rows?: Array<{ entrantId: string; displayName: string; rank: number }>;
      };
      const entries: PoolEntry[] = (table.rows ?? []).map((row) => ({
        entrantId: row.entrantId,
        kind: 'individual',
        fighterName: row.displayName,
        clubAbbrev: null,
        colour: null,
        poolScore: null,
        poolRank: row.rank,
      }));
      const { slots } = await bracket.getTournamentBracket(id);
      const ranking = slots.length > 0 ? computeFinalRanking(slots, entries, null) : [];
      const ordered = ranking.map((e) => ({
        entrantId: e.entrantId,
        place: e.place,
        resultKind: e.resultKind,
        totalRanked: ranking.length,
      }));
      return { decided: ranking.length > 0, ordered, byEntrantId: new Map() };
    },
  };
  return new PeopleContextService(
    supabase as never,
    rounds as never,
    placement as never,
    follows as never,
  );
}

describe('PeopleContextService.enrich', () => {
  beforeEach(() => vi.clearAllMocks());

  it('composes event, tournament, pool, rank, next match and follow state', async () => {
    const { supabase, queue } = makeSupabase();

    queue('global_persons', {
      data: [
        {
          id: 'gp-1',
          slug: 'alex-gobelame',
          display_name: 'Alex Gobelame',
          photo_url: null,
          country_code: 'FR',
          hema_ratings_id: '123',
          clubs: { name: 'BEC Escrime' },
        },
      ],
      error: null,
    });
    // active event-scoped persons
    queue('persons', {
      data: [
        {
          id: 'p-1',
          global_person_id: 'gp-1',
          events: { status: 'in_progress', event_kind: 'standard' },
        },
      ],
      error: null,
    });
    // registrations (regData)
    queue('registrations', {
      data: [
        {
          id: 'r-1',
          person_id: 'p-1',
          tournament_id: 't-1',
          status: 'registered',
          tournaments: { status: 'published' },
        },
      ],
      error: null,
    });
    // fights (scheduled → next match)
    queue('matches', {
      data: [
        {
          id: 'm-1',
          match_number_label: 'M12',
          status: 'scheduled',
          scheduled_at: '2026-07-10T10:00:00Z',
          red_registration_id: 'r-1',
          blue_registration_id: 'r-2',
          pools: { name: 'Pool A', sort_order: 0 },
          lices: { name: 'Piste 3' },
          phases: { config_json: null, tournaments: { status: 'published', weapon: 'longsword' } },
        },
      ],
      error: null,
    });
    // opponent name resolution (registrations, 2nd call)
    queue('registrations', {
      data: [
        {
          id: 'r-2',
          persons: {
            given_name: 'Bob',
            family_name: 'Smith',
            global_persons: { display_name: 'Bob Smith' },
          },
        },
      ],
      error: null,
    });
    // tournaments (with parent event embed)
    queue('tournaments', {
      data: [
        {
          id: 't-1',
          name: 'Longsword Open',
          slug: 'longsword-open',
          events: { id: 'e-1', name: 'Spring Open', slug: 'spring-open' },
        },
      ],
      error: null,
    });
    // pool_members
    // Pool A is round 2's Lower Pool (S2 part 3, Task 14).
    queue('pool_members', {
      data: [
        { registration_id: 'r-1', pools: { name: 'Pool A', tier: 'lower', phases: { round: 2 } } },
      ],
      error: null,
    });

    const follows = {
      filterFollowedGlobalPersons: vi.fn().mockResolvedValue(new Set(['gp-1'])),
    };
    const poolStandings = {
      getPoolStandings: vi.fn().mockResolvedValue({
        rulesetCode: 'x',
        rulesetVersion: '1',
        columns: [],
        rows: [
          {
            rank: 2,
            entrantId: 'r-1',
            displayName: '',
            club: null,
            status: 'in_progress',
            stats: {},
          },
        ],
      }),
    };

    const svc = serviceOf(supabase, poolStandings, noBracket(), follows);
    const [ctx] = await svc.enrich(['gp-1'], 'user-1');

    expect(ctx).toMatchObject({
      globalPersonId: 'gp-1',
      displayName: 'Alex Gobelame',
      clubName: 'BEC Escrime',
      license: '123',
      isFollowing: true,
      event: { id: 'e-1', name: 'Spring Open', slug: 'spring-open' },
      tournament: { id: 't-1', name: 'Longsword Open', slug: 'longsword-open' },
      poolName: 'Pool A',
      poolTier: 'lower',
      rank: 2,
      finalRank: null,
      currentMatch: null,
      nextMatch: {
        kind: 'fight',
        matchId: 'm-1',
        status: 'scheduled',
        label: 'LSW-P1-M12',
        scheduledAt: '2026-07-10T10:00:00Z',
        opponentName: 'Bob Smith',
        poolName: 'Pool A',
        liceName: 'Piste 3',
        eventSlug: 'spring-open',
      },
    });
  });

  it('splits a running bout into currentMatch and resolves final rank once decided', async () => {
    const { supabase, queue } = makeSupabase();

    queue('global_persons', {
      data: [
        {
          id: 'gp-3',
          slug: 'cara-vega',
          display_name: 'Cara Vega',
          photo_url: null,
          country_code: null,
          hema_ratings_id: null,
          clubs: null,
        },
      ],
      error: null,
    });
    queue('persons', {
      data: [
        {
          id: 'p-3',
          global_person_id: 'gp-3',
          events: { status: 'in_progress', event_kind: 'standard' },
        },
      ],
      error: null,
    });
    queue('registrations', {
      data: [
        {
          id: 'r-3',
          person_id: 'p-3',
          tournament_id: 't-3',
          status: 'registered',
          tournaments: { status: 'running' },
        },
      ],
      error: null,
    });
    // One running bout (→ currentMatch) and one scheduled bout (→ nextMatch).
    // The first bout belongs to a Tournament the public cannot see (ruling 91).
    queue('matches', {
      data: [
        {
          id: 'm-draft',
          match_number_label: 'D-1',
          status: 'running',
          scheduled_at: '2026-07-13T08:00:00Z',
          red_registration_id: 'r-3',
          blue_registration_id: 'r-9',
          pools: null,
          lices: { name: 'Piste 9' },
          phases: { tournaments: { status: 'draft' } },
        },
        {
          id: 'm-live',
          match_number_label: '1',
          status: 'running',
          scheduled_at: '2026-07-13T09:00:00Z',
          red_registration_id: 'r-3',
          blue_registration_id: 'r-4',
          pools: null,
          bracket_slots: { round: 2 },
          lices: { name: 'Piste 1' },
          phases: {
            config_json: { bracketSize: 8 },
            tournaments: { status: 'published', weapon: 'longsword' },
          },
        },
        {
          id: 'm-next',
          match_number_label: 'F-1',
          status: 'scheduled',
          scheduled_at: '2026-07-13T10:00:00Z',
          red_registration_id: 'r-3',
          blue_registration_id: 'r-5',
          pools: null,
          lices: { name: 'Piste 1' },
          phases: { tournaments: { status: 'published' } },
        },
      ],
      error: null,
    });
    // opponent name resolution (r-4 live, r-5 next)
    queue('registrations', {
      data: [
        {
          id: 'r-4',
          persons: {
            given_name: 'Dan',
            family_name: 'Roe',
            global_persons: { display_name: 'Dan Roe' },
          },
        },
        {
          id: 'r-5',
          persons: {
            given_name: 'Eve',
            family_name: 'Lin',
            global_persons: { display_name: 'Eve Lin' },
          },
        },
      ],
      error: null,
    });
    queue('tournaments', {
      data: [
        {
          id: 't-3',
          name: 'Rapier Open',
          slug: 'rapier-open',
          events: { id: 'e-3', name: 'Summer Cup', slug: 'summer-cup' },
        },
      ],
      error: null,
    });
    queue('pool_members', {
      data: [{ registration_id: 'r-3', pools: { name: 'Pool B' } }],
      error: null,
    });

    const follows = { filterFollowedGlobalPersons: vi.fn().mockResolvedValue(new Set(['gp-3'])) };
    const poolStandings = {
      getPoolStandings: vi.fn().mockResolvedValue({
        rulesetCode: 'x',
        rulesetVersion: '1',
        columns: [],
        rows: [
          {
            rank: 1,
            entrantId: 'r-3',
            displayName: 'Cara Vega',
            club: null,
            status: 'completed',
            stats: { score: 9 },
          },
          {
            rank: 2,
            entrantId: 'r-4',
            displayName: 'Dan Roe',
            club: null,
            status: 'completed',
            stats: { score: 6 },
          },
        ],
      }),
    };
    // A decided Final: r-3 beats r-4 → champion.
    const phases = {
      getTournamentBracket: vi.fn().mockResolvedValue({
        slots: [
          {
            id: 's-final',
            round: 1,
            position: 1,
            status: 'completed',
            redRegistrationId: 'r-3',
            blueRegistrationId: 'r-4',
            redSideId: 'r-3',
            blueSideId: 'r-4',
            // The ranking reads the stored winner, never the score.
            winnerSideId: 'r-3',
            red: { sideId: 'r-3', kind: 'individual', name: 'Cara Vega', clubAbbrev: null },
            blue: { sideId: 'r-4', kind: 'individual', name: 'Dan Roe', clubAbbrev: null },
            redFighterName: 'Cara Vega',
            blueFighterName: 'Dan Roe',
            redClubAbbrev: null,
            blueClubAbbrev: null,
            redScore: 5,
            blueScore: 3,
          },
        ],
      }),
    };

    const svc = serviceOf(supabase, poolStandings, phases, follows);
    const [ctx] = await svc.enrich(['gp-3'], 'user-1');
    expect(selectOf(supabase, 'matches')).toBe(
      'id, match_number_label, status, scheduled_at, red_registration_id, blue_registration_id, ' +
        'pools ( name, sort_order ), lices ( name ), bracket_slots ( round ), swiss_rounds ( round_number ), ' +
        'phases ( config_json, tournaments ( name, status, weapon ) )',
    );

    expect(ctx).toMatchObject({
      globalPersonId: 'gp-3',
      event: { id: 'e-3', name: 'Summer Cup', slug: 'summer-cup' },
      tournament: { id: 't-3', name: 'Rapier Open', slug: 'rapier-open' },
      rank: 1,
      finalRank: { place: 1, resultKind: 'champion', totalRanked: 2 },
      currentMatch: {
        kind: 'fight',
        matchId: 'm-live',
        status: 'running',
        label: 'LSW-B-SF-M1',
        opponentName: 'Dan Roe',
        liceName: 'Piste 1',
        eventSlug: 'summer-cup',
      },
      nextMatch: {
        kind: 'fight',
        matchId: 'm-next',
        status: 'scheduled',
        opponentName: 'Eve Lin',
        eventSlug: 'summer-cup',
      },
    });
  });

  it('surfaces a live refereeing assignment as currentMatch when not competing', async () => {
    const { supabase, queue } = makeSupabase();

    queue('global_persons', {
      data: [
        {
          id: 'gp-4',
          slug: 'ref-only',
          display_name: 'Ref Only',
          photo_url: null,
          country_code: null,
          hema_ratings_id: null,
          clubs: null,
        },
      ],
      error: null,
    });
    // Live refereeing assignment (resolved before the no-registration early return): the duties
    // page after page, then the bouts, then everybody's duties on those bouts.
    const duties = {
      data: [duty('d-1', 'skill-1', 'm-draft'), duty('d-2', 'skill-9', 'm-ref')],
      error: null,
    };
    queue('referee_assignments', duties);
    queue('referee_assignments', { data: [], error: null });
    queue('referee_assignments', duties);
    queue('matches', {
      data: [
        // A live slot on a Tournament the public cannot see comes first (ruling 91).
        {
          id: 'm-draft',
          status: 'running',
          scheduled_at: '2026-07-13T09:00:00Z',
          match_number_label: 'D-1',
          lices: { name: 'Piste 9' },
          pools: null,
          phases: {
            tournaments: {
              slug: 'draft-open',
              status: 'draft',
              events: { slug: 'autumn-cup', name: 'Autumn Cup' },
            },
          },
        },
        {
          id: 'm-ref',
          status: 'running',
          scheduled_at: '2026-07-13T09:30:00Z',
          match_number_label: '2',
          lices: { name: 'Piste 2' },
          pools: null,
          bracket_slots: { round: 1 },
          phases: {
            config_json: { bracketSize: 8 },
            tournaments: {
              slug: 'saber-open',
              status: 'published',
              weapon: 'sabre',
              events: { slug: 'autumn-cup', name: 'Autumn Cup' },
            },
          },
        },
      ],
      error: null,
    });
    queue('referee_skills', {
      data: [{ id: 'skill-9', name: 'Head referee', color: '#ff0000' }],
      error: null,
    });
    // No active registered events → falls through to base + referee currentMatch.
    queue('persons', { data: [], error: null });

    const follows = { filterFollowedGlobalPersons: vi.fn().mockResolvedValue(new Set(['gp-4'])) };
    const poolStandings = { getPoolStandings: vi.fn() };

    const svc = serviceOf(supabase, poolStandings, noBracket(), follows);
    const [ctx] = await svc.enrich(['gp-4'], 'user-1');
    expect(selectOf(supabase, 'matches')).toBe(
      'id, pool_id, lice_id, status, scheduled_at, match_number_label, lices ( name ), ' +
        'pools ( name, sort_order ), bracket_slots ( round ), swiss_rounds ( round_number ), ' +
        'phases ( config_json, tournaments ( name, slug, status, weapon, events ( slug, name, status, event_kind ) ) )',
    );

    expect(ctx).toMatchObject({
      globalPersonId: 'gp-4',
      tournament: null,
      currentMatch: {
        kind: 'referee',
        matchId: 'm-ref',
        status: 'running',
        label: 'SBR-B-QF-M2',
        skillName: 'Head referee',
        skillColor: '#ff0000',
        liceName: 'Piste 2',
        eventSlug: 'autumn-cup',
        eventName: 'Autumn Cup',
      },
    });
    expect(poolStandings.getPoolStandings).not.toHaveBeenCalled();
  });

  it('returns base identity only when the person has no active events', async () => {
    const { supabase, queue } = makeSupabase();
    queue('global_persons', {
      data: [
        {
          id: 'gp-2',
          slug: 'no-event',
          display_name: 'No Event',
          photo_url: null,
          country_code: null,
          hema_ratings_id: null,
          clubs: null,
        },
      ],
      error: null,
    });
    // Only a completed (terminal) event → filtered out as inactive.
    queue('persons', {
      data: [
        {
          id: 'p-2',
          global_person_id: 'gp-2',
          events: { status: 'completed', event_kind: 'standard' },
        },
      ],
      error: null,
    });

    const follows = { filterFollowedGlobalPersons: vi.fn().mockResolvedValue(new Set()) };
    const poolStandings = { getPoolStandings: vi.fn() };

    const svc = serviceOf(supabase, poolStandings, noBracket(), follows);
    const [ctx] = await svc.enrich(['gp-2'], 'user-1');

    expect(ctx).toMatchObject({
      globalPersonId: 'gp-2',
      displayName: 'No Event',
      event: null,
      tournament: null,
      poolName: null,
      rank: null,
      finalRank: null,
      lastResult: null,
      currentMatch: null,
      nextMatch: null,
    });
    expect(poolStandings.getPoolStandings).not.toHaveBeenCalled();
  });

  it('shows the most recent completed result for an idle followee (last result)', async () => {
    const { supabase, queue } = makeSupabase();

    queue('global_persons', {
      data: [
        {
          id: 'gp-5',
          slug: 'idle-fighter',
          display_name: 'Idle Fighter',
          photo_url: null,
          country_code: null,
          hema_ratings_id: null,
          clubs: null,
        },
      ],
      error: null,
    });
    // Only a completed event → idle, so the last-result fallback runs.
    queue('persons', {
      data: [
        {
          id: 'p-5',
          global_person_id: 'gp-5',
          events: { status: 'completed', event_kind: 'standard' },
        },
      ],
      error: null,
    });
    // fetchLastResults: the completed registration + its tournament/event.
    queue('registrations', {
      data: [
        {
          id: 'r-5',
          status: 'confirmed',
          persons: { global_person_id: 'gp-5' },
          tournaments: {
            id: 't-5',
            name: 'Winter Cup',
            slug: 'winter-cup',
            weapon: 'Sabre',
            status: 'completed',
            events: {
              name: 'Winter 2025',
              slug: 'winter-2025',
              start_date: '2025-12-01',
              event_kind: 'standard',
            },
          },
        },
      ],
      error: null,
    });

    const follows = { filterFollowedGlobalPersons: vi.fn().mockResolvedValue(new Set(['gp-5'])) };
    // Pool-only completed tournament → last result falls back to overall pool rank.
    const poolStandings = {
      getPoolStandings: vi.fn().mockResolvedValue({
        rulesetCode: 'x',
        rulesetVersion: '1',
        columns: [],
        rows: [
          {
            rank: 3,
            entrantId: 'r-5',
            displayName: 'Idle Fighter',
            club: null,
            status: 'completed',
            stats: { score: 5 },
          },
        ],
      }),
    };

    const svc = serviceOf(supabase, poolStandings, noBracket(), follows);
    const [ctx] = await svc.enrich(['gp-5'], 'user-1');

    expect(ctx).toMatchObject({
      globalPersonId: 'gp-5',
      tournament: null,
      currentMatch: null,
      lastResult: {
        eventName: 'Winter 2025',
        eventSlug: 'winter-2025',
        tournamentName: 'Winter Cup',
        tournamentSlug: 'winter-cup',
        weapon: 'Sabre',
        finalRank: { place: 3, resultKind: 'pool' },
      },
    });
  });
});
