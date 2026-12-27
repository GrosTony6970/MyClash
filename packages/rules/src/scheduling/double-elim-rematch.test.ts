import { describe, expect, it } from 'vitest';
import { doubleElimBracket, type DoubleElimBracket } from './double-elim';

/**
 * Eight fighters. Seed 4 beats seed 5, loses the next bout and drops to the losers bracket: her first
 * bout there was against seed 5 again. The bracket is played here with coin-flip results from a seeded
 * draw, through its own refs, and every pair that meets twice is counted.
 */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

/** Who stands on a side, by the refs of the bouts played before it. A ref nobody filled is a fault. */
function sideOf(source: string, known: ReadonlyMap<string, number>): number {
  const who = source.startsWith('seed ') ? Number(source.slice(5)) : known.get(source);
  if (who === undefined) throw new Error(`nobody comes from "${source}"`);
  return who;
}

/** One bracket played to the losers final: the losers-bracket rounds that held a rematch. */
function rematchRounds(bracket: DoubleElimBracket, next: () => number): number[] {
  const known = new Map<string, number>();
  const met = new Set<number>();
  const rounds: number[] = [];
  for (const slot of bracket.slots) {
    if (slot.section === 'GF' || slot.section === 'RESET') continue;
    const [a, b] = [sideOf(slot.homeSource, known), sideOf(slot.awaySource, known)];
    const pair = Math.min(a, b) * 1000 + Math.max(a, b);
    const losers = slot.section === 'LB';
    const round = losers ? slot.round - bracket.wbRounds : slot.round;
    if (met.has(pair)) rounds.push(round);
    met.add(pair);
    const ref = `${losers ? 'LB' : 'WB'}R${round}P${slot.position}`;
    const homeWins = next() < 0.5;
    known.set(`winner of ${ref}`, homeWins ? a : b);
    known.set(`loser of ${ref}`, homeWins ? b : a);
  }
  return rounds;
}

describe('the losers bracket keeps those who met apart', () => {
  it.each([
    // [fighters, cut to the last, rematches a bracket at the most, first round one can come in]
    [8, 8, 0.75, 3],
    [16, 16, 0.85, 4],
    [32, 32, 0.85, 5],
    [64, 64, 0.85, 7],
    [128, 128, 0.85, 7],
    [32, 16, 0.85, 4],
  ])('%i fighters, cut to %i', (count, cut, most, first) => {
    const bracket = doubleElimBracket(count, { repechageEntrySize: cut });
    const next = random(2027);
    // The bigger the bracket, the more each run says: the same work for each size.
    const runs = Math.min(400, Math.round(12_800 / count));
    const rounds = Array.from({ length: runs }, () => rematchRounds(bracket, next)).flat();
    expect(rounds.length / runs).toBeLessThan(most);
    expect(Math.min(...rounds)).toBeGreaterThanOrEqual(first);
  });

  it('drops every loser in once', () => {
    for (const count of [4, 8, 16, 32, 64, 128]) {
      const drops = doubleElimBracket(count)
        .slots.flatMap((s) => [s.homeSource, s.awaySource])
        .filter((ref) => ref.startsWith('loser of WB'));
      expect(new Set(drops).size).toBe(count - 1);
      expect(drops).toHaveLength(count - 1);
    }
  });
});
