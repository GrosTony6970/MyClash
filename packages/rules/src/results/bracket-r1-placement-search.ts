import { playInRivalsOf, type SeedLayout } from './bracket-r1-layout';

/** An entrant of the placement: her Pool (its index) and her place among its seated. */
export interface Placed {
  pool: number;
  place: number;
}

/**
 * (first-round Pool-mate pairs, Pool seconds in their place 1's half, direct seeds' play-in
 * opponents of their own Pool), compared in that order (rulings 1392, 1399).
 */
export type PlacementScore = readonly [number, number, number];

/**
 * The partial assignments (search nodes) the exact search may make before it keeps the best it
 * found: at ≈0.05-0.15 µs a node; 1M nodes ≈ 0.15 s at worst (S7b).
 */
export const PLACEMENT_BUDGET = 1_000_000;

/** Whether `next` is below `score`, term by term (the search's hot path: no allocation). */
export function lowers(next: PlacementScore, score: PlacementScore): boolean {
  if (next[0] !== score[0]) return next[0] < score[0];
  if (next[1] !== score[1]) return next[1] < score[1];
  return next[2] < score[2];
}

/** The best order found, and whether the search made every node it had to (not out of budget). */
export interface Searched<T> {
  order: T[];
  score: PlacementScore;
  exhaustive: boolean;
}

/**
 * The lowest score over every order inside each place (rulings 1392, 1396, 1399), by branch and
 * bound from `incumbent` (seeded place by place; index i holds seed i + 1). A seed is given each
 * entrant of its place still free, in the incumbent's order; the seeds of the smallest places go
 * first (fewest entrants, then seed). A pair counts once both seeds of a first-round slot are
 * given, a half once a Pool's place 1 and place 2 are, a play-in opponent once the direct seed and
 * that play-in seed are; a branch whose score so far is not below the best is cut. A seed that
 * touches no term takes the first entrant left, with no branch. Only a strictly lower score
 * replaces the incumbent, so the answer is deterministic. After `budget` partial assignments
 * (search nodes), the best found is kept and `exhaustive` is false.
 */
export function bestInsidePlaces<T extends Placed>(
  incumbent: readonly T[],
  score: PlacementScore,
  layout: SeedLayout,
  budget: number,
): Searched<T> {
  const search = new PlaceSearch(incumbent, layout, budget);
  const best = search.run(score);
  return { order: best.order, score: best.score, exhaustive: !search.outOfBudget };
}

class PlaceSearch<T extends Placed> {
  private readonly at: number[];
  private readonly seedOf: number[];
  /** Each entrant's Pool-mate of the other of places 1 and 2, or −1. */
  private readonly partner: number[];
  /** Each seed index's play-in rivals, as seed indexes (`playInRivalsOf`). */
  private readonly rivals: number[][];
  /**
   * Each seed index's place, as the seed indexes that hold it: one block, the places being seeded
   * in turn, so the same indexes name the place's entrants in the incumbent.
   */
  private readonly block: number[][];
  /** The seeds to branch on, smallest place first. */
  private readonly branched: number[];
  private nodes = 0;
  outOfBudget = false;
  private best!: { order: T[]; score: PlacementScore };

  constructor(
    private readonly entrants: readonly T[],
    private readonly layout: SeedLayout,
    private readonly budget: number,
  ) {
    const n = entrants.length;
    this.at = Array.from({ length: n }, () => -1);
    this.seedOf = Array.from({ length: n }, () => -1);
    this.partner = entrants.map((e) =>
      e.place > 2 ? -1 : entrants.findIndex((o) => o.pool === e.pool && o.place === 3 - e.place),
    );
    const rivalsBySeed = playInRivalsOf(layout);
    this.rivals = entrants.map((_, i) =>
      (rivalsBySeed.get(i + 1) ?? []).map((seed) => seed - 1).filter((r) => r < n),
    );
    const blocks = new Map<number, number[]>();
    entrants.forEach((e, k) => blocks.set(e.place, [...(blocks.get(e.place) ?? []), k]));
    this.block = entrants.map((e) => blocks.get(e.place)!);
    const size = (i: number) => this.block[i]!.length;
    this.branched = entrants
      .map((_, i) => i)
      .filter((i) => this.touches(i))
      .sort((a, b) => size(a) - size(b) || a - b);
  }

  run(score: PlacementScore): { order: T[]; score: PlacementScore } {
    this.best = { order: [...this.entrants], score };
    this.walk(0, [0, 0, 0]);
    return this.best;
  }

  private opponent(i: number): number {
    return (this.layout.opponentOf.get(i + 1) ?? 0) - 1;
  }

  private half(i: number) {
    return this.layout.halfOf.get(i + 1);
  }

  /** Whether the entrant at seed index i can change the score: every term's ends are branched. */
  private touches(i: number): boolean {
    return (
      this.opponent(i) >= 0 ||
      (this.entrants[i]!.place <= 2 && this.half(i) !== undefined) ||
      this.rivals[i]!.length > 0
    );
  }

  /** What giving seed index i to entrant e adds: (a pair, a half, play-in opponents). */
  private added(i: number, e: number): PlacementScore {
    const pool = this.entrants[e]!.pool;
    const o = this.opponent(i);
    const pair = o >= 0 && this.at[o]! >= 0 && this.entrants[this.at[o]!]!.pool === pool;
    const mate = this.partner[e]!;
    const mateSeed = mate >= 0 ? this.seedOf[mate]! : -1;
    const half =
      mateSeed >= 0 && this.half(i) !== undefined && this.half(i) === this.half(mateSeed);
    let playIns = 0;
    for (const r of this.rivals[i]!) {
      if (this.at[r]! >= 0 && this.entrants[this.at[r]!]!.pool === pool) playIns++;
    }
    return [pair ? 1 : 0, half ? 1 : 0, playIns];
  }

  private walk(k: number, score: PlacementScore): void {
    if (this.outOfBudget || !lowers(score, this.best.score)) return;
    if (k === this.branched.length) {
      this.best = { order: this.complete(), score };
      return;
    }
    const i = this.branched[k]!;
    for (const e of this.block[i]!) {
      if (this.seedOf[e]! >= 0) continue;
      if (++this.nodes > this.budget) {
        this.outOfBudget = true;
        return;
      }
      const [pair, half, playIns] = this.added(i, e);
      this.at[i] = e;
      this.seedOf[e] = i;
      this.walk(k + 1, [score[0] + pair, score[1] + half, score[2] + playIns]);
      this.at[i] = -1;
      this.seedOf[e] = -1;
    }
  }

  /** The order of a leaf: each seed not branched on takes the first entrant of its place left. */
  private complete(): T[] {
    const taken = new Set(this.at.filter((e) => e >= 0));
    return this.entrants.map((_, i) => {
      if (this.at[i]! >= 0) return this.entrants[this.at[i]!]!;
      const e = this.block[i]!.find((k) => !taken.has(k))!;
      taken.add(e);
      return this.entrants[e]!;
    });
  }
}
