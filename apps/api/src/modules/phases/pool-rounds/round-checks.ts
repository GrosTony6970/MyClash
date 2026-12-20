import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import type { EntrantKind } from '../../events/tournament-kind';
import type { PoolPhase } from '../pool-phases';
import { numberedPools, type RoundTarget, type RoundWrites } from './plan-round-writes';
import { roundPoolsOf, type StandingPool } from './pool-round-writes';

/**
 * What the owners of a pool round answer before they write (slice S7, ruling 1062):
 * `PrepareRoundService.checkPrepare` and `DrawRoundService.checkDraw`. A check runs the write's own plan and sends nothing, so the
 * words an organiser says yes to and what the write does cannot disagree.
 */

/** A Pool the round will hold: its number, its seats, its level (null: a round without levels). */
export interface CheckedPool {
  number: number;
  size: number;
  tier: PoolTier | null;
}

/** What a write takes from, or leaves to do on, a round that has its pistes and times. */
export interface RoundLosses {
  /** The bouts that go and had a time or a piste. */
  placedBoutsGone: number;
  /** The Pools that go. */
  poolsGone: number;
  /** The bouts the write adds: none has a time or a piste. All of them when nothing is prepared. */
  newBoutsWithoutTime: number;
  /** A later round is prepared, and its Pools take new numbers. */
  renumbers: boolean;
}

/** `checkPrepare`'s answer. */
export interface PrepareCheck extends RoundLosses {
  kind: EntrantKind;
  /** How many entrants the round is sized for, both levels: those still in that the cuts let on. */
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
}

/** `checkDraw`'s answer. */
export interface DrawCheck extends RoundLosses {
  kind: EntrantKind;
  /** Who goes on, best first: into the Upper level, or into the round when it has no levels. */
  upper: CheckedEntrant[];
  /** Into the Lower level; none without levels. One alone is here and fills no Pool. */
  lower: CheckedEntrant[];
  pools: CheckedPool[];
  /** The round has its Pools already, drawn or not; false: the draw prepares it first. */
  prepared: boolean;
  /** When the round was drawn, as the database says it; null when it is not. */
  drawnAt: string | null;
}

/** The Pools of a plan's target as a check says them, numbered as `planTierWrites` numbers them. */
export const checkedPools = (targets: readonly RoundTarget[], first: number): CheckedPool[] =>
  numberedPools(targets, first).map(({ number, size, tier }) => ({ number, size, tier }));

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
  const placedBoutsGone = now.flatMap((pool) =>
    pool.bouts.filter(
      (bout) => bout.placed && (poolsGone.has(pool.poolId) || boutsGone.has(bout.boutId)),
    ),
  );
  const added = writes.pools.flatMap((pool) => pool.bouts.filter((bout) => bout.boutId === null));
  return {
    placedBoutsGone: placedBoutsGone.length,
    poolsGone: poolsGone.size,
    newBoutsWithoutTime: added.length,
    renumbers: await laterRoundMoves(db, at.phases, at.round, at.first - 1 + writes.pools.length),
  };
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
