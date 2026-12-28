import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { HARD_CODED_DEFAULT_SLOTS } from '../referees/staffing.service';
import { canScore } from '../staff/board-accounts';

/** The reads only the readiness checklist makes (UX U17, U18). Gathering only: no rules here. */

/** The pistes an account that can score is assigned to: one moved to another job keeps its pistes. */
export async function readScoredLices(db: SupabaseClient, eventId: string): Promise<string[]> {
  const { data, error } = await db
    .from('event_staff_lice_assignments')
    .select('lice_id, event_staff_accounts!inner(status, role)')
    .eq('event_id', eventId);
  if (error) throw databaseFailed('the read of event_staff_lice_assignments', error);
  type Row = {
    lice_id: string;
    event_staff_accounts: { status: string | null; role: string | null };
  };
  return ((data ?? []) as unknown as Row[]).flatMap((row) =>
    canScore(row.event_staff_accounts) ? [row.lice_id] : [],
  );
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

type SlotRow<S extends string> = { phase_type: string } & Record<S, Array<{ skill_id: string }>>;

/** The roles each Pool place takes. */
const poolSlots = <S extends string>(rows: ReadonlyArray<SlotRow<S>>, skills: S): string[][] =>
  rows
    .filter((row) => row.phase_type === 'pool')
    .map((row) => row[skills].map(({ skill_id }) => skill_id));

/**
 * The referee places a Pool of each Tournament has, as the roles each takes: the Tournament's own
 * Staffing, else the Event's, else the three roles, as `StaffingService.getResolvedConfig` resolves
 * it. A Tournament with a Staffing of its own and no place for Pools has none.
 */
export async function readPoolPlaces(
  db: SupabaseClient,
  eventId: string,
  tournamentIds: readonly string[],
): Promise<Map<string, string[][]>> {
  const [own, shared] = await Promise.all([
    db
      .from('tournament_slot_config')
      .select('tournament_id, phase_type, tournament_slot_allowed_skills(skill_id)')
      .in('tournament_id', [...tournamentIds]),
    db
      .from('event_slot_config_default')
      .select('phase_type, event_slot_config_default_skills(skill_id)')
      .eq('event_id', eventId),
  ]);
  if (own.error) throw databaseFailed('the read of tournament_slot_config', own.error);
  if (shared.error) throw databaseFailed('the read of event_slot_config_default', shared.error);
  const event = (shared.data ?? []) as unknown as SlotRow<'event_slot_config_default_skills'>[];
  const fallback =
    event.length > 0
      ? poolSlots(event, 'event_slot_config_default_skills')
      : HARD_CODED_DEFAULT_SLOTS.map((slot) => slot.allowedSkillIds);
  const rows = (own.data ?? []) as unknown as Array<
    SlotRow<'tournament_slot_allowed_skills'> & { tournament_id: string }
  >;
  return new Map(
    tournamentIds.map((id) => {
      const mine = rows.filter((row) => row.tournament_id === id);
      return [id, mine.length > 0 ? poolSlots(mine, 'tournament_slot_allowed_skills') : fallback];
    }),
  );
}
