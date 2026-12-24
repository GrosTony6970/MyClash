import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import { databaseFailed, isUniqueViolation } from '../../../common/database-failed';
import { callUntilAnswered } from '../call-until-answered';
import type { DrawRecord } from './draw-into';
import type { RoundPool, RoundWrites } from './plan-round-writes';

/**
 * The database calls of a pool round (migration 0315): its one writer each, and the read of a
 * round's Pools the writers plan from. Every answer is read: a refusal throws.
 */

/** Makes a round's phase, Pools and bouts with no side, in one step. */
export async function preparePoolRound(
  db: SupabaseClient,
  args: {
    tournamentId: string;
    round: PoolRound;
    pools: Array<{ name: string; sort_order: number; labels: string[]; tier: PoolTier | null }>;
    matchRulesId: string;
  },
): Promise<{ phaseId: string; poolIds: string[] }> {
  const { data, error } = await db.rpc('prepare_pool_round', {
    p_tournament: args.tournamentId,
    p_round: args.round,
    p_pools: args.pools,
    p_match_rules: args.matchRulesId,
  });
  if (isUniqueViolation(error)) {
    throw new ConflictException({
      code: 'round_already_prepared',
      message: `Pool round ${args.round} was prepared meanwhile.`,
    });
  }
  if (error) throw databaseFailed('the call of prepare_pool_round', error);
  return data as { phaseId: string; poolIds: string[] };
}

/** `write_pool_round`'s answers (0315, 0353). */
export type RoundWriteAnswer = 'done' | 'already_drawn' | 'not_over' | 'count_changed' | 'stale';

const ANSWERS: readonly string[] = ['done', 'already_drawn', 'not_over', 'count_changed', 'stale'];

/** Two writes waited on each other and Postgres ended this one: nothing of it is written. */
export const DEADLOCK = '40P01';

/**
 * Writes a round that exists, under its lock; with no draw, its Pools and bouts only. Its seats lock
 * their teams in seat order, and a list of teams being saved locks them by id (0346, THE RACES): when
 * Postgres ends this one, the round is planned again, as for a plan that is stale.
 *
 * A draw is one write with one id, made here, so once per plan: when the answer is lost, the same call is
 * sent again, and the function answers `done` for a draw that stands already (0353, ruling 1089). It writes
 * the draw's history line itself. A preparation has no id and is sent once: nobody is told of it, and
 * preparing again repairs it.
 */
export async function writePoolRound(
  db: SupabaseClient,
  args: {
    phaseId: string;
    seenDrawnAt: string | null;
    discard: number;
    matchRulesId: string;
    writes: RoundWrites;
    /** What was drawn, and who pressed; null for a preparation. */
    draw: { record: DrawRecord; actorUserId: string | undefined } | null;
  },
): Promise<RoundWriteAnswer> {
  const sent = {
    p_phase: args.phaseId,
    p_seen_drawn_at: args.seenDrawnAt,
    p_discard: args.discard,
    p_match_rules: args.matchRulesId,
    p_writes: args.writes,
    p_draw: args.draw?.record ?? null,
    // Null, never undefined: JSON drops the key, and PostgREST finds no such function.
    p_write: args.draw ? randomUUID() : null,
    p_actor: args.draw?.actorUserId ?? null,
  };
  const send = () => db.rpc('write_pool_round', sent);
  const { data, error } = await (args.draw ? callUntilAnswered('write_pool_round', send) : send());
  if (error?.code === DEADLOCK) return 'stale';
  if (error) throw databaseFailed('the call of write_pool_round', error);
  if (typeof data !== 'string' || !ANSWERS.includes(data)) {
    throw new Error(`write_pool_round answered ${String(data)}`);
  }
  return data as RoundWriteAnswer;
}

/** Numbers the Pools of every round not drawn after the rounds before it; how many moved. */
export async function renumberPreparedRounds(
  db: SupabaseClient,
  tournamentId: string,
): Promise<number> {
  const { data, error } = await db.rpc('renumber_prepared_rounds', {
    p_tournament: tournamentId,
  });
  if (error) throw databaseFailed('the call of renumber_prepared_rounds', error);
  return Number(data ?? 0);
}

interface PoolRow {
  id: string;
  name: string;
  sort_order: number | null;
  tier: PoolTier | null;
  matches: Array<{
    id: string;
    match_number_label: string | null;
    scheduled_at: string | null;
    lice_id: string | null;
  }> | null;
}

/** A Pool of the round as the database holds it: each bout also says if it has a time or a piste. */
export interface StandingPool extends RoundPool {
  bouts: ReadonlyArray<{ boutId: string; label: string; placed: boolean }>;
}

/** A round's Pools, each with its bouts: what a plan is made from. One round's few Pools. */
export async function roundPoolsOf(db: SupabaseClient, phaseId: string): Promise<StandingPool[]> {
  const { data, error } = await db
    .from('pools')
    .select('id, name, sort_order, tier, matches(id, match_number_label, scheduled_at, lice_id)')
    .eq('phase_id', phaseId)
    .order('sort_order', { ascending: true });
  if (error) throw databaseFailed('the read of pools', error);
  return ((data ?? []) as PoolRow[]).map((row) => ({
    poolId: row.id,
    name: row.name,
    sortOrder: row.sort_order ?? 0,
    tier: row.tier ?? null,
    bouts: (row.matches ?? []).map((bout) => ({
      boutId: bout.id,
      label: bout.match_number_label ?? '',
      placed: (bout.scheduled_at ?? null) !== null || (bout.lice_id ?? null) !== null,
    })),
  }));
}
