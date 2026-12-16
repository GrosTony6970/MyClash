import { describe, expect, it } from 'vitest';
import type { WayBack } from '@myclash/types/tournament-format';
import { FIGHTERS } from './pool-rounds-simulation.harness';
import {
  simulateTiers,
  type TierSettings,
  type TierTournament,
} from './pool-rounds-simulation.tiers.harness';

/**
 * A whole Tournament with levels, from round 1 to the final places (S2 part 3, Task 16): 40
 * Fighters; round 2 has 16 Upper and 16 Lower, round 3 (when there is one) 8 and 8, then a bracket
 * of 8 or none. Each way back, two cards (score first is stage first with levels, decision 57),
 * with fixed results (`pool-rounds-simulation.tiers.harness.ts` says which code runs). Two seeds a
 * case, inside CI's time (lesson of `f20f233de`).
 */
const BACKS: WayBack[] = [{ way: 'places' }, { way: 'seats', seats: 2 }, { way: 'common' }];
const CARDS = ['last-round', 'score-first'] as const;

const ALL: TierSettings[] = [2, 3].flatMap((rounds) =>
  BACKS.flatMap((back, b) =>
    CARDS.flatMap((card, c) =>
      [true, false].flatMap((bracket) =>
        [1, 2].map((s) => ({
          rounds: rounds as 2 | 3,
          back,
          card,
          bracket,
          seed: 13 * rounds + 5 * b + 3 * c + s,
        })),
      ),
    ),
  ),
);

const nameOf = (s: TierSettings) =>
  `${s.rounds} rounds, back by ${s.back.way}, ${s.card}, ${s.bracket ? 'a bracket' : 'no bracket'}, seed ${s.seed}`;

const RUNS = ALL.map((settings) => [nameOf(settings), settings, simulateTiers(settings)] as const);

/** How high a Fighter ends: the round she reached, then her level in it (Upper over Lower). */
function heightOf(sim: TierTournament, id: string): number {
  const last = [...sim.rounds].reverse().find((round) => round.pools.flat().includes(id))!;
  const level = last.levels.lower.includes(id) ? 0 : 1;
  return last.round * 2 + level;
}

describe('a Tournament with levels, simulated whole', () => {
  it('runs every way back, two cards, two or three rounds, with and without a bracket', () => {
    expect(RUNS).toHaveLength(48);
  });

  it.each(RUNS)(
    '%s: nobody is in two Pools of a round, every Fighter who went on fights, in her level',
    (_, settings, sim) => {
      const sizes = [
        [40, 0],
        [16, 16],
        [8, 8],
      ].slice(0, settings.rounds);
      for (const [i, round] of sim.rounds.entries()) {
        const seated = round.pools.flat();
        expect(new Set(seated).size).toBe(seated.length);
        expect([round.levels.upper.length, round.levels.lower.length]).toEqual(sizes[i]);
        const inLevel = (tier: 'upper' | 'lower') =>
          round.after.byPool
            .filter((pool) => (pool.tier ?? 'upper') === tier)
            .flatMap((pool) => pool.rows.map((row) => row.entrantId))
            .sort();
        // No Upper Fighter in a Lower Pool, no Lower one in an Upper Pool.
        expect(inLevel('upper')).toEqual([...round.levels.upper].sort());
        expect(inLevel('lower')).toEqual([...round.levels.lower].sort());
      }
    },
  );

  it.each(RUNS)('%s: the final places hold each Fighter once', (_, __, sim) => {
    const ids = sim.final.map((entry) => entry.entrantId);
    expect([...ids].sort()).toEqual(FIGHTERS.map((f) => f.entrantId).sort());
  });

  it.each(RUNS)('%s: outside the bracket, Upper above Lower above home', (_, __, sim) => {
    const seated = new Set(sim.seats);
    const heights = sim.final
      .filter((entry) => !seated.has(entry.entrantId))
      .map((entry) => heightOf(sim, entry.entrantId));
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
  });

  it.each(RUNS.filter(([, settings]) => settings.bracket))(
    "%s: the bracket's seats come by the way back",
    (_, settings, sim) => {
      const last = sim.rounds.at(-1)!;
      const lower = sim.seats.filter((id) => last.levels.lower.includes(id));
      expect(sim.seats).toHaveLength(8);
      if (settings.back.way === 'places') expect(lower).toEqual([]);
      if (settings.back.way === 'seats') expect(lower).toHaveLength(2);
      if (settings.back.way === 'common') {
        const common = last.after.commonRows
          .filter((row) => row.lastRound === last.round)
          .slice(0, 8)
          .map((row) => row.entrantId);
        expect(sim.seats).toEqual(common);
      }
    },
  );
});
