/**
 * Who goes on after a pool round (S2 part 2; spec "Who goes on, around the cut"): the round's cut
 * read over the ranking of the round that ended. Overall, the best of all the Pools together; by
 * Pool place, every winner, then every second, and so on, and a place with too few seats gives
 * them to its best by the ranking (decision 49: the bracket's rule, `buildCrossPoolSnakeRanking`).
 *
 * Who is out (withdrawn, disqualified) keeps her rank and does not go on; by Pool place she
 * leaves her Pool's list first and its places close up (ruling 1394). A tie at the last place
 * that goes on is never decided by the alphabet: it waits for the organiser's pick (decision 45).
 */
import type { RoundCut } from '../pool-rounds';
import { buildCrossPoolSnakeRanking } from './bracket-r1-seeding';

/** A row of a Pool's table, best first, level or not with the one above (`rankWithinPools`). */
export interface PoolPlaceRow {
  entrantId: string;
  levelWithAbove: boolean;
}

/** A row of the ranking over the rounds (`rankAcrossRounds`): what this rule reads of it. */
export interface GoOnOrderRow extends PoolPlaceRow {
  rank: number;
}

export interface GoOnInput {
  /** The Fighters of the round that ended, best first (`rankAcrossRounds`, that round's only). */
  order: readonly GoOnOrderRow[];
  /** Each Pool's Fighters of that round, best first, each level or not with the one above. */
  byPool: ReadonlyArray<{ poolId: string; rows: ReadonlyArray<PoolPlaceRow> }>;
  cut: RoundCut;
  /** Withdrawn or disqualified: they keep their rank and do not go on. */
  out: ReadonlySet<string>;
  /** The names picked for the places of a tie. */
  pick?: readonly string[];
}

/** Level at the last place that goes on: `places` of `entrantIds` go on. */
export interface RoundTie {
  /** The Pool the tie is in; null for a tie between Pools, or over the whole ranking. */
  poolId: string | null;
  places: number;
  /** In ranking order. */
  entrantIds: string[];
}

export interface GoOn {
  /** Who goes on, in ranking order. Empty while a tie waits for its pick. */
  entrantIds: string[];
  /**
   * Level at the last place: `places` left for `entrantIds`. By Pool place each Pool may have its
   * own (`poolId`), beside one between Pools. Empty with none, or once all are picked.
   */
  ties: RoundTie[];
  /** The last rank that goes on in `order`; null when everyone does. */
  lastRank: number | null;
  /**
   * Who would go on before any pick, in ranking order: a tie settled by the order, which ends with
   * the alphabet (S2 part 3: `stepField`'s `wait: false`).
   */
  provisional: string[];
  /** By Pool place: whole places, and the place shared between Pools. Null for 'overall'. */
  poolPlaces: { whole: number; shared: number | null } | null;
}

/** The pick names other Fighters than the ties' places ask for: the API's 409 `tie_pick_stale`. */
export class PickDoesNotFit extends Error {
  constructor() {
    super('The pick does not fit the tie at the cut');
    this.name = 'PickDoesNotFit';
  }
}

/** Before the pick: who would go on, and the ties found around them. */
interface Choice {
  provisional: string[];
  ties: RoundTie[];
  poolPlaces: GoOn['poolPlaces'];
}

export function whoGoesOn(input: GoOnInput): GoOn {
  const at = new Map(input.order.map((row, i) => [row.entrantId, i]));
  const byPosition = (ids: Iterable<string>) => [...ids].sort((a, b) => at.get(a)! - at.get(b)!);
  const stillIn = input.order.filter((row) => !input.out.has(row.entrantId));
  const goOn = input.cut.goOn;
  if (goOn === null || goOn >= stillIn.length) {
    fitPick(input.pick, []);
    const entrantIds = stillIn.map((row) => row.entrantId);
    return { entrantIds, ties: [], lastRank: null, poolPlaces: null, provisional: entrantIds };
  }
  const level = levelInOrder(input.order, at);
  const choice =
    input.cut.by === 'overall'
      ? overallChoice(stillIn, goOn, level)
      : poolPlaceChoice(input, goOn, level, byPosition);
  const ties = mergeOverlapping(choice.ties, choice.provisional, byPosition);
  const lastRank = Math.max(...choice.provisional.map((id) => input.order[at.get(id)!]!.rank));
  const base = {
    lastRank,
    poolPlaces: choice.poolPlaces,
    provisional: byPosition(choice.provisional),
  };
  if (ties.length === 0) {
    fitPick(input.pick, []);
    return { ...base, entrantIds: byPosition(choice.provisional), ties: [] };
  }
  if (input.pick === undefined) return { ...base, entrantIds: [], ties };
  fitPick(input.pick, ties);
  const tied = new Set(ties.flatMap((tie) => tie.entrantIds));
  const sure = choice.provisional.filter((id) => !tied.has(id));
  return { ...base, entrantIds: byPosition([...sure, ...input.pick]), ties: [] };
}

/** Two Fighters are level when every row of the order from one to the other is level above. */
function levelInOrder(order: readonly GoOnOrderRow[], at: ReadonlyMap<string, number>) {
  return (a: string, b: string): boolean => {
    const [from, to] = [at.get(a)!, at.get(b)!].sort((x, y) => x - y);
    return order.slice(from! + 1, to! + 1).every((row) => row.levelWithAbove);
  };
}

/** The run of `rows` level around the line under `rows[taken - 1]`, if the line splits one. */
function tieAt(
  rows: readonly string[],
  taken: number,
  level: (above: string, below: string) => boolean,
  poolId: string | null,
): RoundTie | null {
  if (taken < 1 || taken >= rows.length || !level(rows[taken - 1]!, rows[taken]!)) return null;
  let from = taken - 1;
  while (from > 0 && level(rows[from - 1]!, rows[from]!)) from -= 1;
  let to = taken;
  while (to + 1 < rows.length && level(rows[to]!, rows[to + 1]!)) to += 1;
  return { poolId, places: taken - from, entrantIds: rows.slice(from, to + 1) };
}

function overallChoice(
  stillIn: readonly GoOnOrderRow[],
  goOn: number,
  level: (a: string, b: string) => boolean,
): Choice {
  const ids = stillIn.map((row) => row.entrantId);
  const tie = tieAt(ids, goOn, level, null);
  return { provisional: ids.slice(0, goOn), ties: tie ? [tie] : [], poolPlaces: null };
}

function poolPlaceChoice(
  input: GoOnInput,
  goOn: number,
  level: (a: string, b: string) => boolean,
  byPosition: (ids: Iterable<string>) => string[],
): Choice {
  const pools = input.byPool.map((pool) => ({
    poolId: pool.poolId,
    rows: stillInOf(pool.rows, input.out),
  }));
  const rank = new Map(input.order.map((row) => [row.entrantId, row.rank]));
  const ranking = pools.map((pool) => ({
    poolId: pool.poolId,
    rows: pool.rows.map((row, i) => ({ rank: i + 1, entrantId: row.entrantId })),
  }));
  const provisional = buildCrossPoolSnakeRanking(ranking, rank)
    .slice(0, goOn)
    .map((row) => row.entrantId);
  const taken = new Set(provisional);
  const whole = wholePlaces(pools, goOn);
  const shared = provisional.length > pools.reduce((n, p) => n + Math.min(p.rows.length, whole), 0);
  const ties: RoundTie[] = [];
  for (const pool of pools) {
    const ids = pool.rows.map((row) => row.entrantId);
    const inPool = ids.filter((id) => taken.has(id)).length;
    // `tieAt` asks about neighbours only: the lower one says whether it is level.
    const below = (_above: string, me: string) => pool.rows[ids.indexOf(me)]!.levelWithAbove;
    const tie = tieAt(ids, inPool, below, pool.poolId);
    if (tie) ties.push(tie);
  }
  if (shared) {
    const atPlace = byPosition(pools.flatMap((pool) => pool.rows[whole]?.entrantId ?? []));
    const tie = tieAt(atPlace, atPlace.filter((id) => taken.has(id)).length, level, null);
    if (tie) ties.push(tie);
  }
  return { provisional, ties, poolPlaces: { whole, shared: shared ? whole + 1 : null } };
}

/**
 * A Pool's rows still in, each level with the one above among THEM: only when everybody between the two
 * is level as well. A mark that spoke of a Fighter now out was read as one about whoever stands above her.
 */
function stillInOf(rows: readonly PoolPlaceRow[], out: ReadonlySet<string>): PoolPlaceRow[] {
  const kept: PoolPlaceRow[] = [];
  let level = true;
  for (const row of rows) {
    level &&= row.levelWithAbove;
    if (out.has(row.entrantId)) continue;
    kept.push({ ...row, levelWithAbove: kept.length > 0 && level });
    level = true;
  }
  return kept;
}

/** The places every Pool fills whole within `goOn` seats. */
function wholePlaces(pools: ReadonlyArray<{ rows: readonly unknown[] }>, goOn: number): number {
  let whole = 0;
  let seats = 0;
  for (;;) {
    const next = pools.filter((pool) => pool.rows.length > whole).length;
    if (next === 0 || seats + next > goOn) return whole;
    seats += next;
    whole += 1;
  }
}

/** Ties that share a Fighter are one tie between Pools: who goes on is decided among them all. */
function mergeOverlapping(
  ties: readonly RoundTie[],
  provisional: readonly string[],
  byPosition: (ids: Iterable<string>) => string[],
): RoundTie[] {
  const merged: RoundTie[] = [];
  for (const tie of ties) {
    const joins = merged.filter((m) => m.entrantIds.some((id) => tie.entrantIds.includes(id)));
    if (joins.length === 0) {
      merged.push(tie);
      continue;
    }
    const ids = new Set([...tie.entrantIds, ...joins.flatMap((m) => m.entrantIds)]);
    const places = provisional.filter((id) => ids.has(id)).length;
    const one = { poolId: null, places, entrantIds: byPosition(ids) };
    merged.splice(0, merged.length, ...merged.filter((m) => !joins.includes(m)), one);
  }
  return merged;
}

/** A pick fits when it gives each tie exactly its places, and names nobody else. */
function fitPick(pick: readonly string[] | undefined, ties: readonly RoundTie[]): void {
  if (pick === undefined) return;
  const names = new Set(pick);
  const tied = new Set(ties.flatMap((tie) => tie.entrantIds));
  const fits =
    names.size === pick.length &&
    pick.every((id) => tied.has(id)) &&
    ties.every((tie) => tie.entrantIds.filter((id) => names.has(id)).length === tie.places);
  if (!fits) throw new PickDoesNotFit();
}
