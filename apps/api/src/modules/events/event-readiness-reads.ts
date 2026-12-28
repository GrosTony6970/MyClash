import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { HARD_CODED_DEFAULT_SLOTS } from '../referees/staffing.service';

/** The reads only the readiness checklist makes (UX U17, U18). Gathering only: no rules here. */

/** The pistes an active staff account is assigned to. */
export async function readScoredLices(db: SupabaseClient, eventId: string): Promise<string[]> {
  const { data, error } = await db
    .from('event_staff_lice_assignments')
    .select('lice_id, event_staff_accounts!inner(status)')
    .eq('event_id', eventId)
    .eq('event_staff_accounts.status', 'active');
  if (error) throw databaseFailed('the read of event_staff_lice_assignments', error);
  return ((data ?? []) as unknown as Array<{ lice_id: string }>).map((row) => row.lice_id);
}

/** The disqualifications nobody decided yet. */
export async function readPendingReviews(
  db: SupabaseClient,
  tournamentIds: readonly string[],
): Promise<Array<{ tournament_id: string }>> {
  const { data, error } = await db
    .from('tournament_penalty_reviews')
    .select('tournament_id')
    .in('tournament_id', [...tournamentIds])
    .eq('status', 'pending');
  if (error) throw databaseFailed('the read of tournament_penalty_reviews', error);
  return (data ?? []) as Array<{ tournament_id: string }>;
}

/** The Registrations these Pools hold; a team's place names none. */
export async function readPooledRegistrations(
  db: SupabaseClient,
  poolIds: readonly string[],
): Promise<string[]> {
  if (poolIds.length === 0) return [];
  const rows = await readEveryRowOfListOrFault<{ id: string; registration_id: string | null }>(
    'the read of pool_members',
    poolIds,
    (ids) => db.from('pool_members').select('id, registration_id').in('pool_id', ids),
  );
  return rows.flatMap((row) => row.registration_id ?? []);
}

/**
 * How many referee places a Pool of each Tournament has: the Tournament's own Staffing, else the
 * Event's, else the three roles, as `StaffingService.getResolvedConfig` resolves it. A Tournament with
 * a Staffing of its own and no place for Pools has none.
 */
export async function readPoolPlaces(
  db: SupabaseClient,
  eventId: string,
  tournamentIds: readonly string[],
): Promise<Map<string, number>> {
  const [own, shared] = await Promise.all([
    db
      .from('tournament_slot_config')
      .select('tournament_id, phase_type')
      .in('tournament_id', [...tournamentIds]),
    db.from('event_slot_config_default').select('phase_type').eq('event_id', eventId),
  ]);
  if (own.error) throw databaseFailed('the read of tournament_slot_config', own.error);
  if (shared.error) throw databaseFailed('the read of event_slot_config_default', shared.error);
  const poolSlots = (rows: ReadonlyArray<{ phase_type: string }>) =>
    rows.filter((row) => row.phase_type === 'pool').length;
  const event = (shared.data ?? []) as Array<{ phase_type: string }>;
  const fallback = event.length > 0 ? poolSlots(event) : HARD_CODED_DEFAULT_SLOTS.length;
  const rows = (own.data ?? []) as Array<{ tournament_id: string; phase_type: string }>;
  return new Map(
    tournamentIds.map((id) => {
      const mine = rows.filter((row) => row.tournament_id === id);
      return [id, mine.length > 0 ? poolSlots(mine) : fallback];
    }),
  );
}
