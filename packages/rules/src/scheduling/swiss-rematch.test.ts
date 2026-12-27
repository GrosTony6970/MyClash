import { describe, expect, it } from 'vitest';
import {
  planSwissRound,
  recommendedRoundCount,
  type SwissGrouping,
  type SwissPairingMethod,
  type SwissPlayer,
} from './swiss';

/**
 * Six fighters, round 3. Two of them fought each other in round 1, and were paired again: every
 * group above had closed on its own, and left those two alone at the bottom. The public page said
 * that nothing else was possible. One more fighter sent down would have been enough.
 *
 * Large fields never show it, and neither do results that follow the ranking. So this plays small
 * fields with results from a seeded draw, and holds every round to the fewest rematches that a
 * search written apart from the engine finds.
 */

/** A small seeded generator: a failure is replayed from the name of its test. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** The fewest rematches of any pairing of these fighters: every pairing is tried. */
function fewestRematches(fighters: SwissPlayer[]): number {
  const known = new Map<string, number>();
  const solve = (left: SwissPlayer[]): number => {
    if (left.length === 0) return 0;
    const key = left.map((p) => p.registrationId).join();
    const seen = known.get(key);
    if (seen !== undefined) return seen;
    const [first, ...others] = left as [SwissPlayer, ...SwissPlayer[]];
    const best = Math.min(
      ...others.map(
        (second) =>
          (first.opponentIds.includes(second.registrationId) ? 1 : 0) +
          solve(others.filter((p) => p !== second)),
      ),
    );
    known.set(key, best);
    return best;
  };
  return solve(fighters);
}

/** One phase; each round answers how many rematches it holds and how few it could. */
function play(
  count: number,
  rounds: number,
  seed: number,
  method: SwissPairingMethod,
  grouping: SwissGrouping = { kind: 'points' },
): Array<{ held: number; fewest: number; paired: number }> {
  const next = random(seed);
  let players: SwissPlayer[] = Array.from({ length: count }, (_, i) => ({
    registrationId: `f${i + 1}`,
    points: 0,
    score: 0,
    opponentIds: [],
    hadBye: false,
    rank: i + 1,
  }));
  return Array.from({ length: rounds }, () => {
    const plan = planSwissRound(players, { pairingMethod: method, grouping });
    const field = players.filter((p) => p.registrationId !== plan.byeRegistrationId);
    const held = plan.pairings.filter((p) => p.rematch).length;
    const answer = {
      held,
      // None is the fewest there is: every pairing is tried only for a round that holds one.
      fewest: held === 0 ? 0 : fewestRematches(field),
      paired: new Set(plan.pairings.flatMap((p) => [p.aId, p.bId])).size,
    };
    const byId = new Map(players.map((p) => [p.registrationId, { ...p }]));
    if (plan.byeRegistrationId) {
      const bye = byId.get(plan.byeRegistrationId)!;
      bye.points += 3;
      bye.hadBye = true;
    }
    for (const { aId, bId } of plan.pairings) {
      const [a, b] = [byId.get(aId)!, byId.get(bId)!];
      a.opponentIds = [...a.opponentIds, bId];
      b.opponentIds = [...b.opponentIds, aId];
      const drawn = next();
      if (drawn < 0.45) a.points += 3;
      else if (drawn < 0.9) b.points += 3;
      else for (const side of [a, b]) side.points += 1;
    }
    players = [...byId.values()]
      .sort((a, b) => b.points - a.points || a.rank - b.rank)
      .map((p, i) => ({ ...p, score: p.points / 3, rank: i + 1 }));
    return answer;
  });
}

const SEEDS = Array.from({ length: 25 }, (_, i) => i + 1);
const METHODS: SwissPairingMethod[] = ['fold', 'adjacent'];

describe('a Swiss round never holds a rematch it could avoid', () => {
  it.each([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])('%i fighters, the advised rounds', (count) => {
    for (const method of METHODS) {
      for (const seed of SEEDS) {
        play(count, recommendedRoundCount(count), seed, method).forEach((round, i) => {
          const where = `${method}, seed ${seed}, round ${i + 1}`;
          expect(round.held, where).toBe(round.fewest);
          expect(round.paired, where).toBe(count - (count % 2));
        });
      }
    }
  });

  it('nor with score bands', () => {
    const bands: SwissGrouping = { kind: 'scoreBands', boundaries: [1, 2] };
    for (const seed of SEEDS) {
      for (const { held, fewest } of play(10, 4, seed, 'fold', bands)) expect(held).toBe(fewest);
    }
  });

  // Past five rounds a field of six has met everybody: one rematch must not bring a second one.
  it.each([4, 6, 8])('%i fighters over nine rounds: no more than it must', (count) => {
    for (const seed of SEEDS) {
      const rounds = play(count, 9, seed, 'fold');
      expect(rounds.map((r) => r.held)).toEqual(rounds.map((r) => r.fewest));
      expect(rounds.at(-1)!.held).toBeGreaterThan(0);
    }
  });
});

// The search used to give up past a number of steps, and a field this size reached it in a late round.
it('sixty fighters over nine rounds: no rematch at all', () => {
  let players: SwissPlayer[] = Array.from({ length: 60 }, (_, i) => ({
    registrationId: `f${i + 1}`,
    points: 0,
    score: null,
    opponentIds: [],
    hadBye: false,
    rank: i + 1,
  }));
  for (let round = 0; round < 9; round += 1) {
    const { pairings } = planSwissRound(players, {
      pairingMethod: 'fold',
      grouping: { kind: 'points' },
    });
    expect(pairings.some((p) => p.rematch)).toBe(false);
    const opponentOf = new Map(
      pairings.flatMap(({ aId, bId }) => [[aId, bId] as const, [bId, aId] as const]),
    );
    const winners = new Set(pairings.map((p) => p.aId));
    players = players
      .map((p) => ({
        ...p,
        points: p.points + (winners.has(p.registrationId) ? 3 : 0),
        opponentIds: [...p.opponentIds, opponentOf.get(p.registrationId)!],
      }))
      .sort((a, b) => b.points - a.points || a.rank - b.rank)
      .map((p, i) => ({ ...p, rank: i + 1 }));
  }
});
