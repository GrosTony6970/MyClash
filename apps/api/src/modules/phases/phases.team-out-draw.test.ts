/**
 * A team out of the Tournament and every new draw (slice 8, D7; rulings 1338, 1351, 1364; Calls 90,
 * 91). A bracket seeded by rating, by draw or by stored seed ranks every team, out ones too, then
 * gives an out team's seat to a team still in when one is left over. A Pool generation, the bracket
 * size, the "not yet in a Pool" list and a Pool seat leave an out team out. Lyon is the best rated
 * and seed 1, then Paris, Nice, Metz, Rouen. Each case where the base answered otherwise says what
 * it answered.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { BEFORE_MADE, seedingWorld, T } from './phases.seeding-out.fixtures';
import { slotsAfter, slotWrites, teamSeat } from './phases.seeding-writes.fixtures';
import { PhasesService } from './phases.service';

type World = ReturnType<typeof seedingWorld>;
type Setup = Parameters<typeof seedingWorld>[0];

const FIVE = ['lyon', 'paris', 'nice', 'metz', 'rouen'];
const FOUR_TEAMS = FIVE.slice(0, 4);
const LYON_SEATED = [teamSeat('slot-1', 'lyon', 'metz'), teamSeat('slot-2', 'paris', 'nice')];
const LYON_REPLACED = [teamSeat('slot-1', 'paris', 'rouen'), teamSeat('slot-2', 'nice', 'metz')];
/** The bracket ranking's read: every team, whether it is out, and since when. */
const RANKING_READ = 'id, seed, created_at, out_status, out_since';

const teams = (field: readonly string[], setup: Partial<Setup> = {}) =>
  seedingWorld({ size: 4, ...setup, kind: 'team', field });
const refill = ({ service }: World) =>
  service.populateBracket(T, {}, 'system', { silentIfGateNotMet: true, seats: 'keep-seated' });
const button = ({ service }: World) =>
  service.populateBracket(T, {}, 'user-1', { seats: 'drop-out' });
const LYON_OUT = { lyon: 'withdrawn' } as const;

describe('by rating: an out team is ranked, and replaced only by a team still in (ruling 1364)', () => {
  it('four teams, Lyon out before the fill: nobody can replace it, Lyon at its seed 1', async () => {
    const world = teams(FOUR_TEAMS, { strategy: 'by-rating', noPools: true, out: LYON_OUT });
    await button(world);
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });

  it('five teams for a bracket of 4, Lyon out before the fill: Rouen seated', async () => {
    const world = teams(FIVE, { strategy: 'by-rating', noPools: true, out: LYON_OUT });
    await button(world);
    // Base: LYON_SEATED (the base ranked every team, out or not, and seated the best four).
    expect(slotWrites(world.db)).toEqual(LYON_REPLACED);
  });

  it('Lyon out after the fill: the re-fill keeps it; the button replaces it in five, not in four', async () => {
    const seated = { strategy: 'by-rating', out: LYON_OUT } as const;
    const refilled = teams(FIVE, { ...seated, stored: FIVE });
    await refill(refilled);
    expect(slotWrites(refilled.db)).toEqual(LYON_SEATED);

    const five = teams(FIVE, { ...seated, stored: FIVE });
    await button(five);
    // Base: LYON_SEATED.
    expect(slotWrites(five.db)).toEqual(LYON_REPLACED);

    const four = teams(FOUR_TEAMS, { ...seated, stored: FOUR_TEAMS });
    await button(four);
    expect(slotWrites(four.db)).toEqual(LYON_SEATED);
  });

  it('ruling 1365: Lyon out before the bracket was made, Nice since, one seat: Nice keeps it', async () => {
    const world = teams(FIVE, {
      strategy: 'by-rating',
      noPools: true,
      out: { lyon: 'withdrawn', nice: 'withdrawn' },
      outSince: { lyon: BEFORE_MADE },
    });
    await button(world);
    // By rating alone Lyon (the best) would keep the seat: Lyon v Rouen, Paris v Metz.
    expect(slotWrites(world.db)).toEqual([
      teamSeat('slot-1', 'paris', 'rouen'),
      teamSeat('slot-2', 'nice', 'metz'),
    ]);
  });

  it('the ranking read: every team, no out filter; the base’s tables, no new read', async () => {
    const world = teams(FIVE, { strategy: 'by-rating', noPools: true });
    await button(world);

    expect(selectsFor(world.db.from, 'teams').slice(0, 2)).toEqual([RANKING_READ, RANKING_READ]);
    expect(filtersFor(world.db.from, 'teams', 'is')).toEqual([]);
    expect(filtersFor(world.db.from, 'teams', 'not')).toEqual([]);
    expect(filtersFor(world.db.from, 'teams', 'eq').slice(0, 2)).toEqual([
      ['tournament_id', T],
      ['tournament_id', T],
    ]);
    expect(queriedTables(world.db.from)).toEqual([
      'phases', // the bracket
      'bracket_slots',
      'matches', // a first-round bout started?
      'phases', // the Pool phase: none
      'teams', // the ranking read, its page and the empty one
      'teams',
      'tournaments', // the rating's weapon
      'teams', // the rosters, its page and the empty one
      'teams',
      'phases', // the config, written first
      ...['bracket_slots', 'matches', 'matches'],
      ...['bracket_slots', 'matches', 'matches'],
      'audit_log',
    ]);
    expect(slotWrites(world.db)).toEqual(LYON_SEATED);
  });
});

// Ruling 1370 (1364/1365 as built), the team twin of Wanda: Brest, out before the bracket, rated
// 7th, takes seed 7 behind the six still in; no place is left empty.
it('Brest, out before the bracket, six in for 8 seats: seed 7', async () => {
  const six = ['lyon', 'paris', 'nice', 'metz', 'rouen', 'lille'];
  const world = teams([...six, 'brest'], {
    size: 8,
    strategy: 'by-rating',
    noPools: true,
    out: { brest: 'withdrawn' },
    outSince: { brest: BEFORE_MADE },
  });
  await button(world);
  expect(slotWrites(world.db)).toEqual([
    teamSeat('slot-1', 'lyon', null),
    teamSeat('slot-2', 'metz', 'rouen'),
    teamSeat('slot-3', 'paris', 'brest'),
    teamSeat('slot-4', 'nice', 'lille'),
  ]);
});

// Closing review 8-3 M1: the status is read through `teamOutStatusOf`, the one reader of the stored
// word; a word 0308's check would refuse reads as in.
it('a stored word that is not one of the two: Lyon ranked as in, at its seed 1', async () => {
  const world = teams(FIVE, {
    strategy: 'by-rating',
    noPools: true,
    out: { lyon: 'excluded' } as never,
    outSince: { lyon: BEFORE_MADE },
  });
  await button(world);
  // Read raw (`!= null`), Lyon was out: LYON_REPLACED.
  expect(slotWrites(world.db)).toEqual(LYON_SEATED);
});

describe('by draw: a re-fill with nothing else changed draws the same', () => {
  it('a draw of four, then Lyon out and seated: the re-fill writes the first fill’s seats', async () => {
    const drawn = { strategy: 'random', randomSeed: 7, noPools: true } as const;
    const first = teams(FOUR_TEAMS, drawn);
    await refill(first);

    const again = teams(FOUR_TEAMS, { ...drawn, slots: slotsAfter(first.db, 4), out: LYON_OUT });
    await refill(again);
    expect(slotWrites(again.db)).toEqual(slotWrites(first.db));
  });
});

describe('no Pool, by stored seed: Lyon (seed 1) out before the bracket was made', () => {
  it('the populate ranks all four and gives Lyon’s seat: a bracket of 3 for Paris, Nice, Metz', async () => {
    const world = teams(FOUR_TEAMS, {
      size: 3,
      noPools: true,
      out: LYON_OUT,
      outSince: { lyon: BEFORE_MADE },
    });
    await refill(world);
    // `singleElimBracket(3)`: R0P1 seed 2 v 3, R1P1 seed 1 v the winner. Base: Lyon at 1.
    expect(slotWrites(world.db)).toEqual([
      teamSeat('r0-slot-1', 'nice', 'metz'),
      teamSeat('slot-1', 'paris', null),
    ]);
    expect(selectsFor(world.db.from, 'teams')).toEqual([RANKING_READ, RANKING_READ]);
  });
});

// ── Pools and the bracket size: the read leaves an out team out (Call 91) ───────────────

const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const team = (id: string, seed: number, out: string | null = null): SupabaseRow => ({
  id,
  seed,
  created_at: '2026-11-01T08:00:00.000Z',
  tournament_id: T,
  name: id,
  color: null,
  logo_url: null,
  out_status: out,
  out_since: out ? BEFORE_MADE : null,
});
const TEAMS = [team('lyon', 1, 'withdrawn'), team('paris', 2), team('nice', 3), team('metz', 4)];
const TOURNAMENT = {
  id: T,
  weapon: null,
  event_id: 'event-1',
  entrant_kind: 'team',
  events: { organization_id: 'org-1' },
  ...TF,
};
/** The filter that leaves an out team out, on each page of the read. */
const IN_ONLY = [
  ['out_status', null],
  ['out_status', null],
];

function makeService(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: { rows: [TOURNAMENT] },
      teams: { rows: TEAMS },
      audit_log: { rows: [] },
      ...seed,
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
  );
  return { service, supabase };
}

describe('a new draw leaves an out team out (ruling 1338)', () => {
  it('the bracket size counts the three teams still in', async () => {
    const { service, supabase } = makeService({
      phases: { rows: [], returning: { id: 'phase-new' } },
      bracket_slots: { rows: [], returning: (_row, i) => ({ id: `slot-${i}` }) },
      matches: { rows: [] },
    });

    await service.generateBracket(T, {}, false, 'actor-1');

    const phase = writesTo(supabase, 'phases').find((write) => write.op === 'insert');
    // Base: a bracket sized for four.
    expect((phase?.row as SupabaseRow)['config_json']).toMatchObject({ fighterCount: 3 });
    expect(selectsFor(supabase.from, 'teams')).toEqual([
      'id, seed, created_at',
      'id, seed, created_at',
    ]);
    expect(filtersFor(supabase.from, 'teams', 'is')).toEqual(IN_ONLY);
  });

  it('a Pool generation seats the three teams still in', async () => {
    const { service, supabase } = makeService({
      phases: { rows: [], returning: { id: 'phase-new' } },
      pools: { rows: [], returning: { id: 'pool-new' } },
      pool_members: { rows: [] },
      matches: { rows: [] },
    });

    await service.generatePools(T, { poolCount: 1, teamSpread: 'seed' });

    const seated = writesTo(supabase, 'pool_members').flatMap((w) => [w.row].flat());
    // Base: Lyon seated too.
    expect(seated.map((member) => (member as SupabaseRow)['team_id'])).toEqual([
      'paris',
      'nice',
      'metz',
    ]);
    expect(filtersFor(supabase.from, 'teams', 'is')).toEqual(IN_ONLY);
  });

  it('the "not yet in a Pool" list omits Lyon', async () => {
    const { service, supabase } = makeService({ pool_members: { rows: [] } });

    const waiting = await service.listUnassignedEntrants(T);

    // Base: Lyon listed first.
    expect(waiting.map((seat) => seat.sideId)).toEqual(['metz', 'nice', 'paris']);
    expect(selectsFor(supabase.from, 'teams')).toEqual(['id, name, color, logo_url']);
    expect(filtersFor(supabase.from, 'teams', 'is')).toEqual([['out_status', null]]);
  });

  it('a Pool seat for Lyon is refused, team_is_out, and nothing is written', async () => {
    const poolPhase = { id: 'phase-1', tournament_id: T, tournaments: { ...TOURNAMENT } };
    const { service, supabase } = makeService({
      pools: {
        rows: [
          { id: 'pool-1', name: 'Pool 1', phase_id: 'phase-1', sort_order: 0, phases: poolPhase },
        ],
      },
      phases: { rows: [{ id: 'phase-1', tournament_id: T, tournaments: TF }] },
      pool_members: { rows: [] },
      matches: { rows: [] },
    });

    const refusal = await service.addPoolTeam('pool-1', 'lyon', 'user-1').catch((e: unknown) => e);

    // Base: Lyon seated in the Pool.
    expect(refusal).toBeInstanceOf(BadRequestException);
    expect((refusal as BadRequestException).getResponse()).toEqual({
      code: 'team_is_out',
      message: 'This team is out of the Tournament: bring it back first.',
    });
    expect(selectsFor(supabase.from, 'teams')).toEqual(['id, out_status']);
    expect(supabase.writes).toEqual([]);
  });

  // Closing review 8-1 M3: read through `teamOutStatusOf`, a word it does not know is "in".
  it('a stored word that is not one of the two: Lyon takes the seat', async () => {
    const poolPhase = { id: 'phase-1', tournament_id: T, tournaments: { ...TOURNAMENT } };
    const { service, supabase } = makeService({
      teams: { rows: [team('lyon', 1, 'excluded')] },
      pools: {
        rows: [
          { id: 'pool-1', name: 'Pool 1', phase_id: 'phase-1', sort_order: 0, phases: poolPhase },
        ],
      },
      phases: { rows: [{ id: 'phase-1', tournament_id: T, tournaments: TF }] },
      pool_members: { rows: [] },
      matches: { rows: [] },
    });

    const answer = await service.addPoolTeam('pool-1', 'lyon', 'user-1').catch((e: unknown) => e);

    // Read raw (`!= null`), refused team_is_out.
    expect(answer).not.toBeInstanceOf(BadRequestException);
    const seated = writesTo(supabase, 'pool_members').flatMap((w) => [w.row].flat());
    expect(seated.map((member) => (member as SupabaseRow)['team_id'])).toEqual(['lyon']);
  });
});
