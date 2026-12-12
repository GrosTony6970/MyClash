import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { OwnWordsError } from '../../common/log-reason';
import {
  filtersFor,
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

/**
 * Team Longsword spreads its Pools and seeds its bracket by the teams' rating (ruling 1109): the
 * average weighted HEMA rating of a team's rated Slot holders. Lyon (seed 4) has Anna 1500 and Ben
 * 1300 on seats 1 and 2, nobody on seat 3, and Chloé 1700 as a Reserve: 1400. Oslo (seed 3) has
 * Eve 1400: a tie with Lyon, which seed order breaks, Oslo first. Rome (seed 2) has Dan 1600. Paris
 * (seed 1) has Fanny, unrated, on seat 1 and Gil 1800 as a Reserve: no rating, so last.
 */

const TEAM_T = 't-team';
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
const TEAMS_READ = 'id, seed, created_at';

const member = (name: string, position: number | null) => ({
  id: `slot-${name}`,
  position,
  person_id: `p-${name}`,
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: name,
    family_name: 'X',
    global_person_id: `g-${name}`,
    hema_ratings_id: `h-${name}`,
  },
});
/** One row serves both reads: the draw's (`id, seed, created_at`) and the roster read. */
const team = (id: string, seed: number, slots: unknown[]): SupabaseRow => ({
  id,
  seed,
  created_at: '2026-11-01T10:00:00.000Z',
  tournament_id: TEAM_T,
  name: id,
  slug: id,
  size: 3,
  color: null,
  logo_url: null,
  team_slots: slots,
});
const TEAMS = [
  team('team-lyon', 4, [member('anna', 1), member('ben', 2), member('chloe', null)]),
  team('team-oslo', 3, [member('eve', 1)]),
  team('team-paris', 1, [member('fanny', 1), member('gil', null)]),
  team('team-rome', 2, [member('dan', 1)]),
];
const RATINGS = new Map([
  ['h-anna', 1500],
  ['h-ben', 1300],
  ['h-chloe', 1700],
  ['h-eve', 1400],
  ['h-gil', 1800],
  ['h-dan', 1600],
]);
/** The Slot holders' ids, in roster (id) order: no Reserve's. */
const SLOT_HOLDER_IDS = ['h-anna', 'h-ben', 'h-eve', 'h-fanny', 'h-dan'];

const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };

function makeService(weapon: string | null, seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: {
        rows: [
          {
            id: TEAM_T,
            weapon,
            event_id: 'event-1',
            entrant_kind: 'team',
            events: { organization_id: 'org-1' },
            ...TF,
          },
        ],
      },
      teams: { rows: TEAMS },
      audit_log: { rows: [] },
      ...seed,
    }),
  );
  const hemaRatings = { resolveWeightedRatings: vi.fn(() => Promise.resolve(RATINGS)) };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    hemaRatings as never,
    orgs as never,
  );
  return { service, supabase, hemaRatings };
}

// ── Pools ──────────────────────────────────────────────────────────────────

const POOLS_SEED: Record<string, TableSeed> = {
  phases: { rows: [], returning: { id: 'phase-new' } },
  pools: { rows: [], returning: { id: 'pool-new' } },
  pool_members: { rows: [] },
  matches: { rows: [] },
};
const membersWritten = (supabase: ReturnType<typeof mockSupabase>) =>
  writesTo(supabase, 'pool_members').flatMap((w) => [w.row].flat()) as SupabaseRow[];

describe('generatePools — a team Tournament spread by rating', () => {
  it('snakes the teams in rating order: Rome, Oslo, Lyon, then unrated Paris', async () => {
    const { service, supabase, hemaRatings } = makeService('longsword', POOLS_SEED);

    await service.generatePools(TEAM_T, { poolCount: 2, teamSpread: 'rating' });

    expect(membersWritten(supabase)).toEqual([
      { pool_id: 'pool-new', team_id: 'team-rome', seed: 1 },
      { pool_id: 'pool-new', team_id: 'team-paris', seed: 2 },
      { pool_id: 'pool-new', team_id: 'team-oslo', seed: 1 },
      { pool_id: 'pool-new', team_id: 'team-lyon', seed: 2 },
    ]);
    // The spread is stored, never the ratings: they change with each sync.
    const phase = writesTo(supabase, 'phases').find((w) => w.op === 'insert')?.row as SupabaseRow;
    expect(phase['config_json']).toEqual({ poolCount: 2, costReport: null, teamSpread: 'rating' });
    // The Slot holders' ids are rated once, by the Tournament's weapon.
    expect(hemaRatings.resolveWeightedRatings).toHaveBeenCalledTimes(1);
    expect(hemaRatings.resolveWeightedRatings).toHaveBeenCalledWith(SLOT_HOLDER_IDS, 'longsword');
    // The draw's own team read, then the one roster read of the Tournament, each paged.
    expect(selectsFor(supabase.from, 'teams')).toEqual([
      TEAMS_READ,
      TEAMS_READ,
      ROSTER_SELECT,
      ROSTER_SELECT,
    ]);
    expect(filtersFor(supabase.from, 'teams', 'in')).toEqual([
      ['tournament_id', [TEAM_T]],
      ['tournament_id', [TEAM_T]],
    ]);
  });

  it('with no weapon rates nobody and spreads in seed order, with no roster read', async () => {
    const { service, supabase, hemaRatings } = makeService(null, POOLS_SEED);

    await service.generatePools(TEAM_T, { poolCount: 2, teamSpread: 'rating' });

    expect(membersWritten(supabase).map((m) => m['team_id'])).toEqual([
      'team-paris',
      'team-lyon',
      'team-rome',
      'team-oslo',
    ]);
    expect(hemaRatings.resolveWeightedRatings).not.toHaveBeenCalled();
    expect(selectsFor(supabase.from, 'teams')).toEqual([TEAMS_READ, TEAMS_READ]);
  });

  it('refuses a draw seed with the rating spread, and writes nothing', async () => {
    const { service, supabase } = makeService('longsword', POOLS_SEED);

    const error = await service
      .generatePools(TEAM_T, { poolCount: 2, teamSpread: 'rating', seed: 7 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'entrant_kind_field',
      field: 'seed',
    });
    expect(supabase.writes).toEqual([]);
  });
});

// ── Bracket ────────────────────────────────────────────────────────────────

/** A bracket of four with no Pools: seed 1 meets seed 4, seed 3 meets seed 2. */
const bracketSeed = (config: Record<string, unknown>): Record<string, TableSeed> => ({
  phases: {
    rows: [
      {
        id: 'bracket-1',
        type: 'single_elim',
        config_json: config,
        tournament_id: TEAM_T,
        tournaments: {
          entrant_kind: 'team',
          event_id: 'event-1',
          events: { organization_id: 'org-1' },
        },
      },
    ],
  },
  bracket_slots: {
    rows: [
      {
        id: 'slot-1',
        phase_id: 'bracket-1',
        round: 1,
        position: 1,
        source_a_ref: 'seed 1',
        source_b_ref: 'seed 4',
      },
      {
        id: 'slot-2',
        phase_id: 'bracket-1',
        round: 1,
        position: 2,
        source_a_ref: 'seed 3',
        source_b_ref: 'seed 2',
      },
    ],
  },
  matches: {
    rows: [{ id: 'm-1', bracket_slot_id: 'slot-1', status: 'scheduled', started_at: null }],
  },
});
/** Each slot's written team sides, by slot id. */
const slotTeams = (supabase: ReturnType<typeof mockSupabase>) =>
  Object.fromEntries(
    writesTo(supabase, 'bracket_slots').map((write) => {
      const row = write.row as SupabaseRow;
      return [scopedTo(write, 'id'), [row['team_a_id'], row['team_b_id']]];
    }),
  );

describe('a team bracket seeded by rating', () => {
  it('ranks Rome, Oslo, Lyon, then unrated Paris, 1..4, and says the source', async () => {
    const { service, supabase, hemaRatings } = makeService(
      'longsword',
      bracketSeed({ seedingStrategy: 'by-rating' }),
    );

    const result = await service.populateBracket(TEAM_T, {}, 'system', { seats: 'keep-seated' });

    expect(result).toMatchObject({ source: 'rating', slotsSeeded: 2 });
    expect(slotTeams(supabase)).toEqual({
      'slot-1': ['team-rome', 'team-paris'],
      'slot-2': ['team-lyon', 'team-oslo'],
    });
    expect(hemaRatings.resolveWeightedRatings).toHaveBeenCalledWith(SLOT_HOLDER_IDS, 'longsword');
    expect(selectsFor(supabase.from, 'teams')).toContain(ROSTER_SELECT);
    expect(selectsFor(supabase.from, 'tournaments')).toContain('weapon');
  });

  it('with no weapon, a reseed by rating rates nobody and moves the teams to seed order', async () => {
    const { service, supabase, hemaRatings } = makeService(null, bracketSeed({}));

    await service.reseedBracketRoundOne('bracket-1', 'actor-1', { strategy: 'by-rating' });

    // Seed order: Paris 1, Rome 2, Oslo 3, Lyon 4.
    expect(slotTeams(supabase)).toEqual({
      'slot-1': ['team-paris', 'team-lyon'],
      'slot-2': ['team-oslo', 'team-rome'],
    });
    expect(hemaRatings.resolveWeightedRatings).not.toHaveBeenCalled();
  });

  // The weapon read fails for a moment: never seed by seed while saying "by rating".
  it('fails when the weapon read is refused, and writes nothing', async () => {
    const { service, supabase, hemaRatings } = makeService('longsword', {
      ...bracketSeed({}),
      tournaments: { data: null, error: { message: 'weapon read refused' } as never },
    });

    const error = await service
      .reseedBracketRoundOne('bracket-1', 'actor-1', { strategy: 'by-rating' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as OwnWordsError).message).toBe('the read of tournaments: no code');
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['weapon']);
    expect(hemaRatings.resolveWeightedRatings).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
  });
});
