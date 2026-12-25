import { MOVABLE_STATUSES } from '../matches/fought-match';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import { phaseOfRound, poolPhasesOf } from '../phases/pool-phases';
import {
  PHASE_VENUE_COLUMNS,
  phaseVenuesOf,
  type PhaseVenueRow,
  type TournamentPhaseVenues,
} from './phase-venues';

/**
 * The database side of a Tournament's phase venues (0108, 0164, 0314): the read, the write of one
 * kind and round, and what "Move now" moves. Every answer of the database is read: a refused write
 * throws, so a save never says "saved" over nothing stored.
 */

/** The assignable phase-venue kinds. */
export const PHASE_VENUE_KINDS = ['pool', 'swiss', 'bracket'] as const;
export type PhaseVenueKind = (typeof PHASE_VENUE_KINDS)[number];

export function isPhaseVenueKind(value: string): value is PhaseVenueKind {
  return (PHASE_VENUE_KINDS as readonly string[]).includes(value);
}

/**
 * A save: each pool round it names, and Swiss and bracket. Left out, a round or a kind stays as
 * it is; `null` clears it.
 */
export interface PhaseVenueAssignments {
  pools?: Array<{ round: PoolRound; venueId: string | null }>;
  swiss?: string | null;
  bracket?: string | null;
}

export interface PhaseVenueWrite {
  kind: PhaseVenueKind;
  round: PoolRound;
  venueId: string | null;
}

/** The writes a save asks for, one per round or kind it names. */
export function phaseVenueWrites(assignments: PhaseVenueAssignments): PhaseVenueWrite[] {
  const pools = (assignments.pools ?? []).map((pool) => ({ kind: 'pool' as const, ...pool }));
  const others = (['swiss', 'bracket'] as const).flatMap((kind) => {
    const venueId = assignments[kind];
    return venueId === undefined ? [] : [{ kind, round: 1 as const, venueId }];
  });
  return [...pools, ...others];
}

export async function readPhaseVenues(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TournamentPhaseVenues> {
  const { data, error } = await db
    .from('tournament_phase_venues')
    .select(PHASE_VENUE_COLUMNS)
    .eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of tournament_phase_venues', error);
  return phaseVenuesOf((data ?? []) as unknown as PhaseVenueRow[]);
}

/** Stores one venue for a kind and round, or clears it. */
export async function writePhaseVenue(
  db: SupabaseClient,
  tournamentId: string,
  write: PhaseVenueWrite,
): Promise<void> {
  const table = db.from('tournament_phase_venues');
  if (write.venueId === null) {
    const { error } = await table
      .delete()
      .eq('tournament_id', tournamentId)
      .eq('phase_kind', write.kind)
      .eq('round', write.round);
    if (error) throw databaseFailed('the delete of tournament_phase_venues', error);
    return;
  }
  const { error } = await table.upsert(
    {
      tournament_id: tournamentId,
      phase_kind: write.kind,
      round: write.round,
      venue_id: write.venueId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'tournament_id,phase_kind,round' },
  );
  if (error) throw databaseFailed('the write of tournament_phase_venues', error);
}

/** The venue stored for a kind and round, or none. */
export async function storedPhaseVenue(
  db: SupabaseClient,
  tournamentId: string,
  kind: PhaseVenueKind,
  round: PoolRound,
): Promise<string | null> {
  const { data, error } = await db
    .from('tournament_phase_venues')
    .select('venue_id')
    .eq('tournament_id', tournamentId)
    .eq('phase_kind', kind)
    .eq('round', round)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournament_phase_venues', error);
  const venueId = (data as { venue_id?: string | null } | null)?.venue_id;
  return venueId ? String(venueId) : null;
}

/**
 * The phases "Move now" moves: one pool round's, or every Swiss or bracket phase. Swiss has its
 * own venue, so a bracket move never sweeps a Swiss phase into the elimination hall.
 */
export async function phaseIdsToMove(
  db: SupabaseClient,
  tournamentId: string,
  kind: PhaseVenueKind,
  round: PoolRound,
): Promise<string[]> {
  if (kind === 'pool') {
    const phase = phaseOfRound(await poolPhasesOf(db, tournamentId), round);
    return phase ? [phase.id] : [];
  }
  const { data, error } = await db
    .from('phases')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('type', kind === 'swiss' ? ['swiss'] : ['single_elim', 'double_elim']);
  if (error) throw databaseFailed('the read of phases', error);
  return ((data ?? []) as Array<{ id: string }>).map((phase) => String(phase.id));
}

/** Every bout of these phases, past PostgREST's cut of 1000: a move acts on each one. */
export async function boutsToMove(
  db: SupabaseClient,
  phaseIds: readonly string[],
): Promise<Array<{ id: string; scheduled_at: string | null }>> {
  try {
    const { rows } = await readEveryRowById<{ id: string; scheduled_at: string | null }>(
      (after) => {
        const query = db
          .from('matches')
          .select('id, scheduled_at')
          .in('phase_id', [...phaseIds])
          .in('status', [...MOVABLE_STATUSES])
          .order('id', { ascending: true });
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      },
    );
    return rows;
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed('a paged read of matches', err);
    throw err;
  }
}
