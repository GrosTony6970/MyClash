/**
 * Each pool round of the format, as the Pools page reads it (`round-states.ts`). Round 1 holds 4
 * Fighters in Pool 1, one of its bouts still to fight; Eve entered late and sits in no Pool. Round 2
 * is prepared, Pool 2, its bout with no time.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { poolRoundStates } from './round-states';

const T = 't-1';
const THREE = {
  poolRounds: 3,
  cuts: [
    { goOn: 2, by: 'overall' },
    { goOn: null, by: 'overall' },
  ],
  ranking: 'last-round',
};
const seat = (id: string) => ({ registration_id: id });

/** Round 1's Pool 1, its one bout on Piste 1, and round 2's prepared Pool 2. */
const POOLS = [
  {
    id: 'pool-1',
    name: 'Pool 1',
    phase_id: 'r1',
    sort_order: 0,
    pool_members: ['a', 'b', 'c', 'd'].map(seat),
    matches: [
      {
        match_number_label: 'L1-P1-M1',
        scheduled_at: '2026-12-19T09:00:00Z',
        status: 'completed',
        lices: { name: 'Piste 1' },
      },
    ],
  },
  {
    id: 'pool-2',
    name: 'Pool 2',
    phase_id: 'r2',
    sort_order: 1,
    pool_members: [],
    matches: [{ match_number_label: 'L1-P2-M1', scheduled_at: null, status: 'scheduled' }],
  },
];

/** A team Tournament's five teams, the fifth out (ruling 1427). */
const TEAMS = ['t-a', 't-b', 't-c', 't-d', 't-e'].map((id) => ({
  id,
  tournament_id: T,
  seed: null,
  created_at: '2026-12-18T09:00:00Z',
  out_status: id === 't-e' ? 'withdrawn' : null,
  out_since: id === 't-e' ? '2026-12-18T10:00:00Z' : null,
}));

function db(
  format: unknown = THREE,
  pools: unknown[] = POOLS,
  kind: 'individual' | 'team' = 'individual',
  weapon: string | null = 'longsword',
) {
  return mockSupabase({
    tournaments: {
      rows: [{ id: T, name: 'Sabre Open', format_json: format, weapon, entrant_kind: kind }],
    },
    teams: { rows: TEAMS },
    phases: {
      rows: [
        { id: 'r1', tournament_id: T, type: 'pool', round: 1, drawn_at: null, config_json: {} },
        { id: 'r2', tournament_id: T, type: 'pool', round: 2, drawn_at: null, config_json: {} },
      ],
    },
    registrations: {
      rows: ['a', 'b', 'c', 'd', 'eve'].map((id) => ({
        id,
        tournament_id: T,
        status: 'registered',
      })),
    },
    pools: { rows: pools as never },
    matches: {
      rows: [
        { id: 'm1', phase_id: 'r1', status: 'completed' },
        { id: 'm2', phase_id: 'r1', status: 'scheduled' },
      ],
    },
  });
}

// S2 part 3: the levels after round 1, 2 Upper and the 3 others Lower (Eve included).
describe('poolRoundStates with levels', () => {
  it('a round with levels says its Upper and Lower Fighters, planned; others say none', async () => {
    const tiered = {
      ...THREE,
      cuts: [
        { goOn: 2, by: 'overall', tiers: { lower: null, back: { way: 'places' } } },
        THREE.cuts[1],
      ],
    };
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(db(tiered).service as never, notOver, T);
    expect(states.map((s) => [s.round, s.tiers, s.fighters])).toEqual([
      [1, null, 4],
      [2, { upper: 2, lower: 3 }, 5],
      // Places only: round 3 comes from round 2's Upper level alone.
      [3, null, 2],
    ]);
  });

  it("a prepared Pool's line says its level", async () => {
    const tiered = {
      ...THREE,
      cuts: [
        { goOn: 2, by: 'overall', tiers: { lower: null, back: { way: 'places' } } },
        THREE.cuts[1],
      ],
    };
    const pools = [POOLS[0]!, { ...POOLS[1]!, tier: 'lower' }];
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(db(tiered, pools).service as never, notOver, T);
    expect(states[1]!.poolLines.map((line) => [line.name, line.tier])).toEqual([
      ['Pool 2', 'lower'],
    ]);
  });
});

describe('poolRoundStates of a team Tournament (ruling 1427)', () => {
  it('plans round 2 from the teams still in, the out team left out', async () => {
    const tiered = {
      ...THREE,
      cuts: [
        { goOn: 2, by: 'overall', tiers: { lower: null, back: { way: 'places' } } },
        { goOn: null, by: 'overall' },
      ],
    };
    const supabase = db(tiered, POOLS, 'team');
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(supabase.service as never, notOver, T);
    expect(states.map((s) => [s.round, s.tiers, s.fighters])[1]).toEqual([
      2,
      { upper: 2, lower: 2 },
      4,
    ]);
    expect(selectsFor(supabase.from, 'tournaments')).toContain('entrant_kind');
    expect(selectsFor(supabase.from, 'teams')).toEqual(
      expect.arrayContaining(['id, seed, created_at', 'id, out_since']),
    );
  });
});

describe('poolRoundStates', () => {
  it('round 1 drawn (its seated Fighters), round 2 prepared, round 3 missing', async () => {
    // Round 1 still has a bout to fight: no tie is read for round 2; round 3's round before is
    // not over either (the ranking after it says so).
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(db().service as never, notOver, T);
    expect(states.map((s) => [s.round, s.state, s.fighters, s.pools, s.boutsLeftBefore])).toEqual([
      [1, 'drawn', 4, 1, null],
      [2, 'prepared', 2, 1, 1],
      [3, 'missing', 2, 0, 0],
    ]);
    expect(states[1]!.boutsWithoutTime).toEqual(['LSW-P2-M1']);
    expect(states[0]!.boutsWithoutTime).toEqual([]);
    expect(states.every((s) => s.ties.length === 0 && s.agrees === null)).toBe(true);
  });

  it("codes a bout with no time by the Tournament's name when it has no weapon", async () => {
    const supabase = db(THREE, POOLS, 'individual', null);
    const notOver = async () => ({ roundOver: false }) as never;
    const states = await poolRoundStates(supabase.service as never, notOver, T);
    expect(states[1]!.boutsWithoutTime).toEqual(['SAB-P2-M1']);
    expect(selectsFor(supabase.from, 'tournaments')).toContain('weapon, name');
  });

  it('says which round has a bout started: round 2 not yet, so its ranking card is open', async () => {
    const supabase = db();
    const states = await poolRoundStates(
      supabase.service as never,
      async () => ({ roundOver: false }) as never,
      T,
    );
    expect(states.map((s) => s.started)).toEqual([true, false, false]);
    // A drawn Pool counts its seats; a prepared one the round-robin its bouts were made for.
    expect(states.map((s) => s.poolLines)).toEqual([
      [
        {
          name: 'Pool 1',
          tier: null,
          seats: 4,
          piste: 'Piste 1',
          startsAt: '2026-12-19T09:00:00Z',
        },
      ],
      [{ name: 'Pool 2', tier: null, seats: 2, piste: null, startsAt: null }],
      [],
    ]);
    // The double ignores projections: a status left out of the read would read as not started.
    expect(selectsFor(supabase.from, 'pools')).toContain(
      'name, sort_order, tier, pool_members(registration_id), matches(match_number_label, scheduled_at, status, lices(name))',
    );
  });
});
