/**
 * packages/rules/src/scheduling/largest-matching.ts
 *
 * The most pairs that can be made at once, when only some pairs are allowed:
 * a maximum matching of a general graph, by Edmonds' blossom algorithm.
 *
 * Trying every pairing is exponential, and a limit on the tries makes the
 * answer a guess. This one is exact, and its time grows with the cube of the
 * number of people at the worst, whatever pairs are allowed.
 *
 * How it goes: pairs are made first come, first served. Then, from each person
 * left alone, it looks for a chain "free pair, made pair, free pair, …" that
 * ends on another person left alone, and swaps the pairs along it: one pair
 * more. A chain that bites its own tail (an odd ring, the blossom) is folded
 * into one point, its base, and the search goes on.
 *
 * Pure and deterministic.
 */

const NOBODY = -1;

/** The state of one search from one person left alone. */
interface Search {
  /** Who each person is paired with now. */
  mate: number[];
  /** The person before this one on the chain. */
  before: number[];
  /** The point each person is folded into; itself when it is in no ring. */
  base: number[];
  reached: boolean[];
}

/** How many pairs, among `count` people, when `allowed` says who may be with whom. */
export function largestMatching(count: number, allowed: (i: number, j: number) => boolean): number {
  const mate = Array.from({ length: count }, () => NOBODY);
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count && mate[i] === NOBODY; j += 1) {
      if (mate[j] === NOBODY && allowed(i, j)) [mate[i], mate[j]] = [j, i];
    }
  }
  for (let alone = 0; alone < count; alone += 1) {
    if (mate[alone] === NOBODY) addOnePair(alone, mate, allowed);
  }
  return mate.filter((m) => m !== NOBODY).length / 2;
}

/** Look for a chain from `root` to another person left alone, and swap the pairs along it. */
function addOnePair(
  root: number,
  mate: number[],
  allowed: (i: number, j: number) => boolean,
): void {
  const search: Search = {
    mate,
    before: mate.map(() => NOBODY),
    base: mate.map((_, i) => i),
    reached: mate.map((_, i) => i === root),
  };
  const { before, base, reached } = search;
  const queue = [root];
  for (const from of queue) {
    for (let to = 0; to < mate.length; to += 1) {
      if (to === from || base[from] === base[to] || mate[from] === to || !allowed(from, to)) {
        continue;
      }
      if (to === root || (mate[to] !== NOBODY && before[mate[to]!] !== NOBODY)) {
        queue.push(...foldRing(search, from, to));
      } else if (before[to] === NOBODY) {
        before[to] = from;
        if (mate[to] === NOBODY) return swapAlong(search, to);
        reached[mate[to]!] = true;
        queue.push(mate[to]!);
      }
    }
  }
}

/** Fold the ring that `from` and `to` close into its base. Answers who can be searched from now. */
function foldRing(search: Search, from: number, to: number): number[] {
  const { base, reached } = search;
  const top = sharedBase(search, from, to);
  const inRing = new Set<number>();
  markSide(search, from, top, to, inRing);
  markSide(search, to, top, from, inRing);
  const added: number[] = [];
  base.forEach((b, i) => {
    if (!inRing.has(b)) return;
    base[i] = top;
    if (reached[i]) return;
    reached[i] = true;
    added.push(i);
  });
  return added;
}

/** The first point that the two chains back to the root share. */
function sharedBase({ mate, before, base }: Search, a: number, b: number): number {
  const seen = new Set<number>();
  for (let at = base[a]!; ; at = base[before[mate[at]!]!]!) {
    seen.add(at);
    if (mate[at] === NOBODY) break;
  }
  let at = base[b]!;
  while (!seen.has(at)) at = base[before[mate[at]!]!]!;
  return at;
}

/** One side of a ring, from `from` up to its base: each of its people can be reached the other way too. */
function markSide(
  { mate, before, base }: Search,
  from: number,
  top: number,
  other: number,
  inRing: Set<number>,
): void {
  let at = from;
  let next = other;
  while (base[at] !== top) {
    inRing.add(base[at]!).add(base[mate[at]!]!);
    before[at] = next;
    next = mate[at]!;
    at = before[next]!;
  }
}

function swapAlong({ mate, before }: Search, end: number): void {
  let at = end;
  while (at !== NOBODY) {
    const from = before[at]!;
    const next = mate[from]!;
    mate[at] = from;
    mate[from] = at;
    at = next;
  }
}
