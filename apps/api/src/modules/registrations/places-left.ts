/**
 * places-left.ts — how many places a Tournament of individuals has left: the one owner of that count,
 * read by every door that seats somebody (`RegistrationsService`) and by Claude's `draft_registrations`.
 * A team Tournament counts its teams (`teams/team-cap.ts`).
 *
 * A place is taken by a Fighter registered or checked in. The waiting list takes none, and somebody
 * withdrawn or disqualified gives theirs back. Race: N entries at once can all read the last place and
 * overrun the cap by N − 1. Named, accepted.
 */
import { databaseFailed } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';

export interface TournamentPlaces {
  registeredCount: number;
  maxParticipants: number;
  /** 0 when the Tournament is full, and when it was seated above its cap. */
  left: number;
}

/** The places of the Tournament, or null when it has no cap. */
export async function placesOf(
  db: SupabaseService['service'],
  tournamentId: string,
): Promise<TournamentPlaces | null> {
  // A cap that cannot be read is not "no cap", nor a count "nobody entered".
  const { data: tournament, error: capError } = await db
    .from('tournaments')
    .select('max_participants')
    .eq('id', tournamentId)
    .maybeSingle();
  if (capError) throw databaseFailed('the read of tournaments', capError);
  const maxParticipants =
    (tournament as { max_participants: number | null } | null)?.max_participants ?? null;
  if (maxParticipants == null) return null;
  const { data, error } = await db
    .from('registrations')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('status', ['registered', 'checked_in']);
  if (error) throw databaseFailed('the read of registrations', error);
  const registeredCount = (data ?? []).length;
  return { registeredCount, maxParticipants, left: Math.max(0, maxParticipants - registeredCount) };
}
