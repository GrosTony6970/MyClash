import type { SupabaseClient } from '@supabase/supabase-js';
import { teamOutStatusOf } from '@myclash/types/team-out';
import { databaseFailed } from '../../common/database-failed';
import { teamBackFull } from './team-refusals';

/** The Tournament's teams as the cap reads them: every slug, and how many teams are still in. */
export interface TeamsUnderCap {
  /** Every team's slug, out teams included: `teams_tournament_slug_key` holds them all. */
  slugs: string[];
  /** The teams still in (`out_status` null): only these take a place under the cap. */
  inCount: number;
}

/**
 * The cap's count of "how many places are taken" (ruling 1366), for Add team and Bring back: an
 * out team frees its place, as a withdrawn Fighter does (`registrations.service.ts`,
 * `assertCapacityForCreate`). One read gives both the slugs a new team must avoid and the count.
 * The Event overview counts its teams in its own batched read (`getTeamsOfTeamTournaments`,
 * `events.service.ts`), on the same rule: `out_status` null.
 */
export async function teamsUnderCap(
  db: SupabaseClient,
  tournamentId: string,
): Promise<TeamsUnderCap> {
  const { data, error } = await db
    .from('teams')
    .select('slug, out_status')
    .eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of teams', error);
  const rows = (data ?? []) as Array<{ slug: string; out_status: unknown }>;
  return {
    slugs: rows.map((row) => row.slug),
    inCount: rows.filter((row) => teamOutStatusOf(row.out_status) === null).length,
  };
}

/**
 * Bring back takes a place, as a Fighter's undo does (ruling 1366): refused with 409
 * `team_back_full` when the teams still in fill the cap. No cap: no count read. N presses at once
 * (Bring backs, Add teams) can all pass the count and overrun the cap by N − 1: the
 * count-then-write race the Registrations and Add team accept. Named, accepted.
 */
export async function refuseBackWhileFull(db: SupabaseClient, tournamentId: string): Promise<void> {
  const { data, error } = await db
    .from('tournaments')
    .select('max_participants')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  const cap = (data as { max_participants: number | null } | null)?.max_participants ?? null;
  if (cap == null) return;
  const { inCount } = await teamsUnderCap(db, tournamentId);
  if (inCount >= cap) throw teamBackFull(inCount, cap);
}
