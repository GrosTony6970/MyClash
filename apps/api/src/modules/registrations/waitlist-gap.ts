/**
 * waitlist-gap.ts — the places of a Tournament's waiting list, 1 to N with no gap: the one owner of
 * every write that moves somebody already on it. Nobody is seated by it. One write a person, each into
 * a free place: the database refuses a place taken twice and a place below 1 (0078).
 *
 * `closeWaitlistGap`: somebody has left the list, and everybody behind them moves up by one, from the
 * front. For a promote, a delete and both force deletes. A gap makes the queue look longer than it is:
 * `addToWaitlist` reads the highest place, so it would answer "full" too early.
 *
 * Whoever left is out already, and that cannot be undone here: a read or a write that fails is logged
 * and reported, never thrown, and the gap stays. Race: two people who leave at once can leave a gap
 * too, for each close reads the queue before the other has moved it. The order of the queue holds.
 *
 * `writeWaitlistOrder`: the organiser's own order. Nothing is done before it, so a write that fails is
 * thrown and stops it.
 */
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';

/** How a fault that leaves a gap is reported. */
export const WAITLIST_GAP_DOOR = 'registrations/waitlist-gap';

const writePlace = (db: SupabaseService['service'], id: string, place: number) =>
  db.from('registrations').update({ waitlist_position: place }).eq('id', id);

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
  if (error) return reportDatabaseFault('the read of registrations', error, WAITLIST_GAP_DOOR);
  for (const row of (data ?? []) as { id: string; waitlist_position: number }[]) {
    const { error: lost } = await writePlace(db, row.id, row.waitlist_position - 1);
    if (lost) return reportDatabaseFault('the write of registrations', lost, WAITLIST_GAP_DOOR);
  }
}

/**
 * The waiting list in the order of `ids`, everybody on it: first each into a free place above
 * `highest`, in that order, then each into 1..N.
 *
 * A failure half-way leaves everybody on the list, each with a place of their own, and a gap. In the
 * first pass whoever was moved stands behind the others; in the second the order is the one asked.
 * The same reorder sent again repairs both. Race: somebody who enters the list, is promoted or leaves
 * at the same moment can make a write fail, or leave a gap.
 */
export async function writeWaitlistOrder(
  db: SupabaseService['service'],
  ids: readonly string[],
  highest: number,
): Promise<void> {
  for (const above of [highest, 0]) {
    for (const [index, id] of ids.entries()) {
      const { error } = await writePlace(db, id, above + index + 1);
      if (error) throw databaseFailed('the write of registrations', error);
    }
  }
}
