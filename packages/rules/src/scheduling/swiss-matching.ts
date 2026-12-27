/**
 * packages/rules/src/scheduling/swiss-matching.ts
 *
 * The pairing search underneath `swiss.ts`.
 *
 * Split out for the same reason `double-elim-slots.ts` is: `swiss.ts` decides
 * WHO belongs in a bracket (bye, score groups, downfloat), and this module
 * decides how the fighters in one bracket get paired off, and how few
 * rematches a set of fighters needs. Keeping them apart means the
 * round-construction rules can be read without the graph search, and the
 * search can be reasoned about without the tournament vocabulary.
 *
 * Fighters are indices into the round's field, in rank order.
 *
 * Pure and deterministic — same input, same pairs, every time.
 */

import { largestMatching } from './largest-matching';
import type { SwissPairingMethod, SwissPlayer } from './swiss';

/** Two fighters of the field. */
export type IndexPair = [number, number];

/** "These two have already fought each other". */
export type HaveMet = (i: number, j: number) => boolean;

/** Symmetric "these two have already played" test over the field's indices. */
export function haveMetLookup(field: SwissPlayer[]): HaveMet {
  const indexById = new Map(field.map((p, i) => [p.registrationId, i]));
  const met = field.map(() => new Set<number>());
  field.forEach((player, i) => {
    for (const opponentId of player.opponentIds) {
      // Opponents outside this field — withdrawn, or on the bye — cannot
      // constrain it and are skipped rather than looked up.
      const j = indexById.get(opponentId);
      if (j !== undefined) {
        met[i]!.add(j);
        met[j]!.add(i);
      }
    }
  });
  return (i, j) => met[i]!.has(j);
}

/**
 * The fewest rematches that pair all of these fighters, an even number of
 * them: whoever the largest pairing of new opponents leaves out has to meet
 * somebody again.
 */
export function fewestRematches(fighters: readonly number[], haveMet: HaveMet): number {
  const pairs = largestMatching(fighters.length, (i, j) => !haveMet(fighters[i]!, fighters[j]!));
  return fighters.length / 2 - pairs;
}

/**
 * Where the pairing method WANTS each place of a bracket to be paired.
 *
 * fold     — place i against i + size/2, i.e. top half vs bottom half (FIDE).
 * adjacent — 1v2, 3v4 straight down the table (score7).
 */
function idealPartner(size: number, method: SwissPairingMethod): (place: number) => number {
  if (method === 'fold') {
    const half = size / 2;
    return (place) => (place < half ? place + half : place - half);
  }
  return (place) => (place % 2 === 0 ? place + 1 : place - 1);
}

/**
 * Pair a whole bracket, with the fewest rematches it needs.
 *
 * Always pairs the highest-ranked unpaired fighter next: with somebody new
 * before a rematch, then with the closest to the method's ideal partner, and
 * only where the others need no rematch more because of it. So an
 * unconstrained bracket gets the method's pairing exactly, and a rematch that
 * cannot be avoided falls as low in the ranking as it can.
 */
export function pairBracket(
  bracket: readonly number[],
  method: SwissPairingMethod,
  haveMet: HaveMet,
): IndexPair[] {
  const place = new Map(bracket.map((fighter, i) => [fighter, i]));
  const ideal = idealPartner(bracket.length, method);
  const pairs: IndexPair[] = [];
  let unpaired = bracket;
  let left = fewestRematches(bracket, haveMet);

  while (unpaired.length > 0) {
    const [first, ...others] = unpaired as [number, ...number[]];
    const cost = (second: number) => (haveMet(first, second) ? 1 : 0);
    const away = (second: number) => Math.abs(place.get(second)! - ideal(place.get(first)!));
    const without = (second: number) => others.filter((i) => i !== second);
    const second = [...others]
      .sort((x, y) => cost(x) - cost(y) || away(x) - away(y) || x - y)
      .find((i) => cost(i) + fewestRematches(without(i), haveMet) === left)!;
    pairs.push([first, second]);
    left -= cost(second);
    unpaired = without(second);
  }
  return pairs;
}
