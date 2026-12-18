import { describe, expect, it } from 'vitest';
import { computeCost, pairKey, searchRound } from '@myclash/rules/scheduling';
import {
  FIGHTERS,
  simulateTournament,
  type SimRound,
  type SimSettings,
} from './pool-rounds-simulation.harness';

/**
 * A whole Tournament of pool rounds, from round 1 to the final places (S2 part 2; spec "Done when"
 * 3 and 12): 40 Fighters, 24 go on, then 12 when there are three rounds, then a bracket of 8 or
 * none. Every ranking card, every way to choose who goes on and every way to draw, with fixed
 * results (`pool-rounds-simulation.harness.ts` says which code runs).
 */
const CARDS = ['last-round', 'stage-first', 'score-first'] as const;
const WAYS = ['overall', 'by-pool-place'] as const;
const DRAWS = ['balanced', 'by-strength', 'random'] as const;

const ALL: SimSettings[] = [2, 3].flatMap((rounds) =>
  CARDS.flatMap((card) =>
    WAYS.flatMap((by) =>
      DRAWS.flatMap((how) =>
        [true, false].map((bracket) => ({
          rounds: rounds as 2 | 3,
          card,
          by,
          how,
          bracket,
          seed: 7 * rounds + CARDS.indexOf(card) + 3 * WAYS.indexOf(by) + 11 * DRAWS.indexOf(how),
        })),
      ),
    ),
  ),
);

const nameOf = (s: SimSettings) =>
  `${s.rounds} rounds, ${s.card}, ${s.by}, ${s.how}, ${s.bracket ? 'a bracket' : 'no bracket'}`;

const RUNS = ALL.map(
  (settings) => [nameOf(settings), settings, simulateTournament(settings)] as const,
);

/** The pairs of the round's Pools that met in the rounds before, counted here. */
function repeated(round: SimRound, before: readonly SimRound[]): number {
  const met = new Set(
    before.flatMap((r) =>
      r.pools.flatMap((pool) => pool.flatMap((a) => pool.map((b) => pairKey(a, b)))),
    ),
  );
  let count = 0;
  for (const pool of round.pools) {
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++)
        if (met.has(pairKey(pool[i]!, pool[j]!))) count += 1;
    }
  }
  return count;
}

/**
 * A swap of two Fighters of two Pools that lowers the draw's own cost (`computeCost`: a pair that
 * met, a pair of one club, a Fighter away from her home row). The draw's promise: a pair that met
 * stays together only when parting them costs more than it saves. Its search is read again
 * (`searchRound`), as its Pools do not show the rows it weighed.
 */
function cheaperSwap(round: SimRound): string | null {
  const search = searchRound(round.draw);
  const cost = (slots: typeof search.slots) =>
    computeCost(slots, search.fighters, search.poolCount, search.settings, search.costs);
  const now = cost(search.slots);
  const slots = search.slots;
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      if (slots[i]!.poolIndex === slots[j]!.poolIndex) continue;
      const swapped = [...slots];
      swapped[i] = { ...slots[j]!, entrantId: slots[i]!.entrantId };
      swapped[j] = { ...slots[i]!, entrantId: slots[j]!.entrantId };
      if (cost(swapped) < now) return `${slots[i]!.entrantId} <-> ${slots[j]!.entrantId}`;
    }
  }
  return null;
}

/** Each Pool of the search, its Fighters sorted: to compare with the Pools the draw gave. */
function searchedPools(round: SimRound): string[][] {
  const { slots, poolCount } = searchRound(round.draw);
  return Array.from({ length: poolCount }, (_, pool) =>
    slots
      .filter((slot) => slot.poolIndex === pool)
      .map((slot) => slot.entrantId)
      .sort(),
  );
}

describe('a Tournament of pool rounds, simulated whole', () => {
  it('runs every card, way to choose, way to draw, number of rounds, with and without a bracket', () => {
    expect(RUNS).toHaveLength(72);
    // The fixed results hold ties at the cut, so the pick is tested.
    expect(
      RUNS.filter(([, , sim]) => sim.rounds.some((round) => round.ties.length > 0)).length,
    ).toBeGreaterThan(0);
  });

  it.each(RUNS)(
    '%s: nobody is in two Pools of a round, and every Fighter who went on fights',
    (_, settings, sim) => {
      const sizes = [40, 24, 12].slice(0, settings.rounds);
      for (const [i, round] of sim.rounds.entries()) {
        const seated = round.pools.flat();
        expect(new Set(seated).size).toBe(seated.length);
        expect([...seated].sort()).toEqual([...round.wentOn].sort());
        expect(seated).toHaveLength(sizes[i]!);
        expect(round.pools.every((pool) => pool.length >= 2)).toBe(true);
        const fought = round.after.byPool.flatMap((pool) => pool.rows.map((row) => row.entrantId));
        expect([...fought].sort()).toEqual([...seated].sort());
        const before = new Set(sim.rounds[i - 1]?.pools.flat() ?? round.wentOn);
        expect(round.wentOn.filter((id) => !before.has(id))).toEqual([]);
      }
    },
  );

  it.each(RUNS)('%s: a tie at the cut goes the way of the pick', (_, __, sim) => {
    for (const round of sim.rounds.slice(1)) {
      for (const tie of round.ties) {
        const picked = tie.entrantIds.slice(0, tie.places);
        const left = tie.entrantIds.slice(tie.places);
        expect(picked.every((id) => round.wentOn.includes(id))).toBe(true);
        expect(left.some((id) => round.wentOn.includes(id))).toBe(false);
      }
    }
  });

  it.each(RUNS)('%s: the final places hold each Fighter once', (_, __, sim) => {
    const ids = sim.final.map((entry) => entry.entrantId);
    expect(ids).toHaveLength(40);
    expect([...ids].sort()).toEqual(FIGHTERS.map((f) => f.entrantId).sort());
    const places = sim.final.map((entry) => entry.place);
    expect(places).toEqual([...places].sort((a, b) => a - b));
  });

  it.each(RUNS)('%s: the Pools and the final places are one list', (_, settings, sim) => {
    const order = sim.rounds.at(-1)!.after.rows.map((row) => row.entrantId);
    const seated = new Set(sim.seats);
    const finalIds = sim.final.map((entry) => entry.entrantId);
    if (settings.bracket) {
      expect(sim.seats).toHaveLength(8);
      const lastRound = new Set(sim.rounds.at(-1)!.pools.flat());
      expect(sim.seats.filter((id) => !lastRound.has(id))).toEqual([]);
      expect(new Set(finalIds.slice(0, 8))).toEqual(seated);
    }
    expect(finalIds.slice(sim.seats.length)).toEqual(order.filter((id) => !seated.has(id)));
  });

  it.each(RUNS)(
    '%s: the draw names its repeated bouts, and no swap would part one more cheaply',
    (_, __, sim) => {
      for (const [at, round] of sim.rounds.entries()) {
        expect(round.repeatedBouts).toBe(repeated(round, sim.rounds.slice(0, at)));
        expect(searchedPools(round)).toEqual(round.pools.map((pool) => [...pool].sort()));
        expect(`${round.round}: ${cheaperSwap(round)}`).toBe(`${round.round}: null`);
      }
    },
  );
});
