import { bergerSchedule } from '@myclash/rules/scheduling';

/**
 * The writes that make a pool round's Pools what they should be (S2 part 2, Task 10): the one
 * plan `write_pool_round` (0315) carries out under the round's lock. Pure.
 *
 * Each Pool keeps its row, its referees and its bouts, in label order: Marie's pistes, times and
 * referees stay. A Pool's bouts are relabelled from `bergerSchedule` of its size: a Pool whose size
 * changed has ALL its labels written again, as the number in a label is padded by the Pool's own
 * total (`M07` beside `M1` sorts wrong where three SQL reads sort labels as text). Bouts too many
 * go; missing ones are added with no time. Pools too many go, the last ones first; a Pool that
 * would hold fewer than 2 goes (it has no bout, so it would never count as finished). New Pools
 * take the next numbers. With the Fighters of a draw (`entrantIds`, the Pool's seat order), each
 * Pool's seats are written and each bout takes the pair `bergerSchedule` gives it, home red,
 * away blue (`poolBoutSides`'s order).
 */

/** A Pool of the round as it stands, its bouts in label order. */
export interface RoundPool {
  poolId: string;
  name: string;
  sortOrder: number;
  bouts: ReadonlyArray<{ boutId: string; label: string }>;
}

/** What a Pool of the round should hold: its size, and later its Fighters (the draw). */
export interface RoundTarget {
  size: number;
  entrantIds: string[] | null;
}

export interface RoundWrites {
  /** The Pools and bouts this plan was made from: `write_pool_round` answers `stale` otherwise. */
  plannedPools: string[];
  plannedBouts: string[];
  removePools: string[];
  pools: Array<{
    /** Null: a new Pool. */
    poolId: string | null;
    name: string;
    sortOrder: number;
    /** The Pool's seats in order, written whole; null: not written (a preparation). */
    members: string[] | null;
    removeBouts: string[];
    /**
     * The Pool's bouts after the write, in label order; a null id is a new bout. With a draw, each
     * names its two sides.
     */
    bouts: Array<{ boutId: string | null; label: string; red?: string; blue?: string }>;
  }>;
}

const NUMBERED = /^Pool \d+$/;

/**
 * The plan from `now` (the round's Pools by sort order) to `target`. `firstNumber` is the number
 * of the round's first Pool: the Pools before it, plus one (decision 30).
 */
export function planRoundWrites(
  now: readonly RoundPool[],
  target: readonly RoundTarget[],
  firstNumber: number,
): RoundWrites {
  const sorted = [...now].sort((a, b) => a.sortOrder - b.sortOrder);
  const wanted = target.filter((pool) => pool.size >= 2);
  const pools = wanted.map((pool, i) => {
    const number = firstNumber + i;
    const kept = sorted[i];
    const berger = bergerSchedule(pool.size, { liceLabel: '1', poolLabel: String(number) });
    const seats = pool.entrantIds;
    // Labels of one Pool share their padding: text order is bout order.
    const bouts = [...(kept?.bouts ?? [])].sort((a, b) =>
      a.label < b.label ? -1 : a.label > b.label ? 1 : 0,
    );
    return {
      poolId: kept?.poolId ?? null,
      name: kept && !NUMBERED.test(kept.name) ? kept.name : `Pool ${number}`,
      sortOrder: number - 1,
      members: seats ? [...seats] : null,
      removeBouts: bouts.slice(berger.length).map((bout) => bout.boutId),
      bouts: berger.map((pair, b) => ({
        boutId: bouts[b]?.boutId ?? null,
        label: pair.label,
        ...(seats ? { red: seats[pair.homeIndex]!, blue: seats[pair.awayIndex]! } : {}),
      })),
    };
  });
  return {
    plannedPools: sorted.map((pool) => pool.poolId),
    plannedBouts: sorted.flatMap((pool) => pool.bouts.map((bout) => bout.boutId)),
    removePools: sorted.slice(wanted.length).map((pool) => pool.poolId),
    pools,
  };
}
