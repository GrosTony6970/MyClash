import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import type { EntrantKind } from '../../events/tournament-kind';
import { databaseFailed } from '../../../common/database-failed';
import { inListChunks } from '../../../common/postgrest-in-list';
import { sameNameKey } from '../../identity/same-name';
import { ACTIVE_STATUSES } from '../../matches/referee-assignment-index';
import type { PoolPhase } from '../pool-phases';
import { numberedPools, type RoundTarget, type RoundWrites } from './plan-round-writes';
import { roundPoolsOf, type StandingPool } from './pool-round-writes';

/**
 * What the owners of a pool round answer before they write (slice S7, ruling 1062):
 * `PrepareRoundService.checkPrepare` and `DrawRoundService.checkDraw`. A check runs the write's own
 * plan and sends nothing, so the words an organiser says yes to and what the write does cannot
 * disagree.
 */

/**
 * A Pool the round will hold: its number, its name as the write leaves it (a renamed Pool keeps
 * its own: "Gold"), its seats, its level (null: a round without levels).
 */
export interface CheckedPool {
  number: number;
  name: string;
  size: number;
  tier: PoolTier | null;
}

/** A Pool that goes: its name as it stands today, and its level (null: one without). */
export interface GonePool {
  name: string;
  tier: PoolTier | null;
}

/** What a write takes from, or leaves to do on, a round that has its pistes and times. */
export interface RoundLosses {
  /** The bouts that go and had a time or a piste. */
  placedBoutsGone: number;
  /**
   * The Pools that go, in the round's order, named as they are BEFORE the write. A Pool that stays
   * may take that name: Upper Pool 6 goes, and Lower Pool 7 becomes Pool 6. Its level tells the two
   * apart.
   */
  poolsGone: GonePool[];
  /**
   * The referee duties that stand on the Pools and the bouts that go, and go with them (0179). One
   * on a bout that stays, or whose names a new draw changes, moves with it: not counted.
   */
  dutiesGone: number;
  /** The bouts the write adds: none has a time or a piste. All of them when nothing is prepared. */
  newBoutsWithoutTime: number;
  /** A later round is prepared, and its Pools take new numbers. */
  renumbers: boolean;
}

/** `checkPrepare`'s answer. */
export interface PrepareCheck extends RoundLosses {
  kind: EntrantKind;
  /**
   * How many entrants the round is sized for, both levels: those still in that the cuts let on. One
   * alone in the Lower level is counted, and has no Pool in `targets`.
   */
  fighters: number;
  targets: CheckedPool[];
  /** The round as it is prepared now; null when it is not. */
  was: { pools: number } | null;
}

/** One who goes on: the name as the ranking has it, and the club's full name (a team has none). */
export interface CheckedEntrant {
  entrantId: string;
  name: string;
  club: string | null;
  /**
   * Another entrant of the ranking after the round before has that name, whether they go on or not: the
   * name alone does not say who goes on.
   */
  nameShared: boolean;
}

/** Each of `ids` as the ranking `rows` name them, in that order. */
export function checkedEntrants(
  rows: ReadonlyArray<{
    entrantId: string;
    displayName: string;
    club?: { name: string } | null;
  }>,
  ids: readonly string[],
): CheckedEntrant[] {
  const keyOf = (name: string) => sameNameKey({ givenName: name, familyName: null });
  const byId = new Map(rows.map((row) => [row.entrantId, row]));
  const named = new Map<string | null, number>();
  for (const { displayName } of rows) {
    named.set(keyOf(displayName), (named.get(keyOf(displayName)) ?? 0) + 1);
  }
  return ids.map((entrantId) => {
    const row = byId.get(entrantId)!;
    return {
      entrantId,
      name: row.displayName,
      club: row.club?.name ?? null,
      nameShared: named.get(keyOf(row.displayName))! > 1,
    };
  });
}

/** `checkDraw`'s answer. */
export interface DrawCheck extends RoundLosses {
  kind: EntrantKind;
  /**
   * Who goes on, best first: into the Upper level, or into the round when it has no levels. Each of
   * them has a seat in `pools`.
   */
  upper: CheckedEntrant[];
  /** Into the Lower level; none without levels. One alone is here and has no seat in `pools`. */
  lower: CheckedEntrant[];
  pools: CheckedPool[];
  /** The round has its Pools already, drawn or not; false: the draw prepares it first. */
  prepared: boolean;
  /** When the round was drawn, as the database says it; null when it is not. */
  drawnAt: string | null;
}

/**
 * The Pools of a plan's target as a check says them: numbered as `planTierWrites` numbers them, and
 * named by `writes`, that plan, which holds them in the same order.
 */
export const checkedPools = (
  targets: readonly RoundTarget[],
  first: number,
  writes: RoundWrites,
): CheckedPool[] =>
  numberedPools(targets, first).map(({ number, size, tier }, i) => ({
    number,
    name: writes.pools[i]!.name,
    size,
    tier,
  }));

/** An instant in microseconds, the database's own precision: a `Date` drops the last three digits. */
const microsecondsOf = (at: string): number => {
  const fraction = (/\.(\d+)/.exec(at)?.[1] ?? '').padEnd(6, '0');
  return Date.parse(at) * 1000 + Number(fraction.slice(3, 6));
};

/** Two `drawn_at`s as `write_pool_round` compares them: `Z` and `+00:00` are one instant. */
export const sameDrawnAt = (a: string | null, b: string | null): boolean =>
  a === b || (a !== null && b !== null && microsecondsOf(a) === microsecondsOf(b));

/** What `writes` (the plan over `now`) loses, for a preparation and for a draw. */
export async function roundLosses(
  db: SupabaseClient,
  at: {
    phases: readonly PoolPhase[];
    round: PoolRound;
    /** The number of the round's first Pool. */
    first: number;
    now: readonly StandingPool[];
    writes: RoundWrites;
  },
): Promise<RoundLosses> {
  const { now, writes } = at;
  const poolsGone = new Set(writes.removePools);
  const boutsGone = new Set(writes.pools.flatMap((pool) => pool.removeBouts));
  const gone = now.flatMap((pool) =>
    pool.bouts.filter((bout) => poolsGone.has(pool.poolId) || boutsGone.has(bout.boutId)),
  );
  const added = writes.pools.flatMap((pool) => pool.bouts.filter((bout) => bout.boutId === null));
  return {
    placedBoutsGone: gone.filter((bout) => bout.placed).length,
    poolsGone: now
      .filter((pool) => poolsGone.has(pool.poolId))
      .map(({ name, tier }) => ({ name, tier })),
    dutiesGone: await dutiesOn(
      db,
      writes.removePools,
      gone.map((bout) => bout.boutId),
    ),
    newBoutsWithoutTime: added.length,
    renumbers: await laterRoundMoves(db, at.phases, at.round, at.first - 1 + writes.pools.length),
  };
}

/**
 * The referee duties that stand on these Pools and bouts. A duty names one of the two, never both
 * (`referee_assignments_scope_check`). Counted by the database, so never cut at a page; nothing goes,
 * nothing is read.
 */
async function dutiesOn(
  db: SupabaseClient,
  poolIds: readonly string[],
  boutIds: readonly string[],
): Promise<number> {
  const countOn = async (column: 'pool_id' | 'match_id', ids: string[]) => {
    const { count, error } = await db
      .from('referee_assignments')
      .select('id', { count: 'exact', head: true })
      .in(column, ids)
      .in('status', [...ACTIVE_STATUSES]);
    if (error) throw databaseFailed('the read of referee_assignments', error);
    return count ?? 0;
  };
  const counts = await Promise.all([
    ...inListChunks(poolIds).map((ids) => countOn('pool_id', ids)),
    ...inListChunks(boutIds).map((ids) => countOn('match_id', ids)),
  ]);
  return counts.reduce((sum, n) => sum + n, 0);
}

/**
 * Whether `renumber_prepared_rounds` (0315), which the write ends with, moves the round prepared
 * after this one: its Pools go on from `last`, the highest number of this round. A later round that
 * is drawn never gets here: this round is drawn then, and neither prepared nor drawn again.
 */
async function laterRoundMoves(
  db: SupabaseClient,
  phases: readonly PoolPhase[],
  round: PoolRound,
  last: number,
): Promise<boolean> {
  const later = phases.find((phase) => phase.round > round);
  if (!later) return false;
  const pools = await roundPoolsOf(db, later.id);
  return pools.some((pool, i) => pool.sortOrder !== last + i);
}
