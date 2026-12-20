/**
 * waitlist-gap.ts — the waiting list of a Tournament once somebody has left it: everybody behind them
 * moves up by one. The one owner, for a promote, a delete and both force deletes. A gap makes the queue
 * look longer than it is: `addToWaitlist` reads the highest place, so it would answer "full" too early.
 *
 * Nobody is seated by it. One write a person, from the front, each into the place just freed: the
 * database refuses a place taken twice and a place below 1 (0078).
 *
 * Whoever left is out already, and that cannot be undone here: a read or a write that fails is logged
 * and reported, never thrown, and the gap stays. Race: two people who leave at once can leave a gap
 * too, for each close reads the queue before the other has moved it. The order of the queue holds.
 */
import { reportDatabaseFault } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';

const DOOR = 'registrations/waitlist-gap';

/** `place`: the one they held, null for somebody who was not waiting (then nothing moves). */
export async function closeWaitlistGap(
  db: SupabaseService['service'],
  tournamentId: string,
  place: number | null,
): Promise<void> {
  if (place == null) return;
  const { data, error } = await db
    .from('registrations')
    .select('id, waitlist_position')
    .eq('tournament_id', tournamentId)
    .eq('status', 'waitlist')
    .gt('waitlist_position', place)
    .order('waitlist_position', { ascending: true });
  if (error) return reportDatabaseFault('the read of registrations', error, DOOR);
  for (const row of (data ?? []) as { id: string; waitlist_position: number }[]) {
    const { error: lost } = await db
      .from('registrations')
      .update({ waitlist_position: row.waitlist_position - 1 })
      .eq('id', row.id);
    if (lost) return reportDatabaseFault('the write of registrations', lost, DOOR);
  }
}
