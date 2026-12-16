/**
 * The Pool doors of a Tournament with two pool rounds (0313).
 *
 * The story: Longsword (t-1) ran round 1 in Pools 1 and 2; round 2 has its phase. A Pool's number
 * goes on from the rounds before (decision 30), and every bout code reads it from the Pool's place,
 * never from a name typed by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { selectsFor, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { makeService, pool, seat, T } from './phases.pool-faults.fixtures';

afterEach(() => vi.restoreAllMocks());

const TWO_ROUNDS = {
  rows: [
    { id: 'phase-1', tournament_id: T, type: 'pool', round: 1, drawn_at: null },
    { id: 'phase-2', tournament_id: T, type: 'pool', round: 2, drawn_at: null },
  ],
};

/** Round 1's two Pools; the database hands the new one its id. */
const POOLS_WITH_NEW = { rows: [pool('pool-1'), pool('pool-2')], returning: { id: 'pool-3' } };

describe('Add Pool, in a round', () => {
  it("adds round 2's first Pool after round 1's two: Pool 3, in round 2's phase", async () => {
    const { service, supabase } = makeService({ phases: TWO_ROUNDS, pools: POOLS_WITH_NEW });

    await expect(service.addEmptyPool(T, 'user-1', 2)).resolves.toEqual({
      id: expect.any(String),
      name: 'Pool 3',
      sortOrder: 2,
    });
    expect(writesTo(supabase, 'pools').map((write) => write.row)).toEqual([
      { phase_id: 'phase-2', name: 'Pool 3', sort_order: 2 },
    ]);
  });

  it('refuses a Pool of round 3 while round 2 has none: no phase of round 3 with nothing under it', async () => {
    const onlyRoundOne = { rows: [TWO_ROUNDS.rows[0]!] };
    const { service, supabase } = makeService({ phases: onlyRoundOne, pools: POOLS_WITH_NEW });

    const error = await service.addEmptyPool(T, 'user-1', 3).catch((e: unknown) => e);

    expect((error as { getResponse: () => unknown }).getResponse()).toMatchObject({
      code: 'round_before_missing',
    });
    expect(supabase.writes).toEqual([]);
  });

  it('adds to round 1 when no round is named, as before', async () => {
    const { service, supabase } = makeService({ phases: TWO_ROUNDS, pools: POOLS_WITH_NEW });

    await service.addEmptyPool(T, 'user-1');

    expect(writesTo(supabase, 'pools').map((write) => write.row)).toEqual([
      { phase_id: 'phase-1', name: 'Pool 3', sort_order: 2 },
    ]);
  });
});

/** Pools 1 to 4 in round 1, Pools 5 to 8 in round 2: the numbers go on. */
const EIGHT_POOLS = Array.from({ length: 8 }, (_, n) => ({
  ...pool('pool-1'),
  id: `pool-${n + 1}`,
  name: `Pool ${n + 1}`,
  phase_id: n < 4 ? 'phase-1' : 'phase-2',
  sort_order: n,
  pool_members: [],
}));

describe('the Pool lists, over two rounds', () => {
  it('the Matches tab lists the 8 Pools, each with its round', async () => {
    const { service } = makeService({
      phases: TWO_ROUNDS,
      pools: { rows: EIGHT_POOLS },
      vw_tournament_query_matches: { rows: [] },
    });

    const pools = await service.listPoolsWithMatches(T);

    expect(pools.map((p) => [p.poolName, p.round])).toEqual(
      EIGHT_POOLS.map((p, n) => [p.name, n < 4 ? 1 : 2]),
    );
  });

  it('GET pools names each round and its phase, and each Pool its round', async () => {
    const { service } = makeService({
      phases: TWO_ROUNDS,
      pools: { rows: EIGHT_POOLS },
      registrations: { rows: [] },
    });

    const answer = await service.listTournamentPools(T);

    expect(answer.rounds).toEqual([
      { round: 1, phaseId: 'phase-1', drawnAt: null },
      { round: 2, phaseId: 'phase-2', drawnAt: null },
    ]);
    expect(answer.pools.map((p) => [p.name, p.round])).toEqual(
      EIGHT_POOLS.map((p, n) => [p.name, n < 4 ? 1 : 2]),
    );
  });

  // S2 part 3, Task 14: round 2's Pools 5 and 6 are Upper, 7 and 8 Lower.
  it('both lists name each Pool its level, read from the Pool', async () => {
    const levelled = EIGHT_POOLS.map((p, n) => ({
      ...p,
      tier: n < 4 ? null : n < 6 ? 'upper' : 'lower',
    }));
    const { service, supabase } = makeService({
      phases: TWO_ROUNDS,
      pools: { rows: levelled },
      registrations: { rows: [] },
      vw_tournament_query_matches: { rows: [] },
    });

    const matchesTab = await service.listPoolsWithMatches(T);
    const answer = await service.listTournamentPools(T);

    const tiers = levelled.map((p) => p.tier);
    expect(matchesTab.map((p) => p.tier)).toEqual(tiers);
    expect(answer.pools.map((p) => p.tier)).toEqual(tiers);
    const selects = selectsFor(supabase.from, 'pools').filter((s) => s.includes('name'));
    expect(selects).toHaveLength(2);
    for (const select of selects) expect(select).toMatch(/^id, name, tier, /);
  });

  it("lists a Pool's seats by seed, whatever order the draw wrote them in", async () => {
    const drawn = {
      ...pool('pool-1'),
      phase_id: 'phase-2',
      pool_members: [3, 1, 4, 2].map((seed) => ({
        registration_id: `reg-${seed}`,
        team_id: null,
        seed,
        registrations: { id: `reg-${seed}`, persons: { given_name: `F${seed}`, family_name: 'R' } },
        teams: null,
      })),
    };
    const { service } = makeService({
      phases: TWO_ROUNDS,
      pools: { rows: [drawn] },
      registrations: { rows: [] },
    });

    const answer = await service.listTournamentPools(T);

    expect(answer.pools[0]!.members.map((m) => m.seed)).toEqual([1, 2, 3, 4]);
  });
});

describe("a Pool's bouts made again", () => {
  it("take the Pool's number from its place, not from a name typed by hand", async () => {
    const renamed: SupabaseRow = { ...pool('pool-1'), name: 'Final pool', sort_order: 4 };
    const { service, supabase } = makeService({
      pools: { rows: [renamed, pool('pool-2')] },
      pool_members: {
        rows: [
          seat('reg-ada', 1, 'pool-1'),
          seat('reg-ben', 2, 'pool-1'),
          seat('reg-eve', 3, 'pool-1'),
        ],
      },
    });

    await service.removePoolMember('pool-1', 'reg-ada', 'user-1');

    const made = writesTo(supabase, 'matches')
      .filter((write) => write.op === 'insert')
      .flatMap((write) => [write.row].flat() as SupabaseRow[]);
    expect(made.map((row) => row['match_number_label'])).toEqual(['L1-P5-M1']);
  });
});
