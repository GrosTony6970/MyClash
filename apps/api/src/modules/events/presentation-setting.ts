import type { SupabaseClient } from '@supabase/supabase-js';
import type { PresentationFrom } from '@myclash/types/presentation';
import { isOver } from '../../common/live-status';
import { databaseReason } from '../../common/log-reason';
import {
  PRESENTABLE_SELECT,
  presentableBoutOf,
  presentableInputOf,
} from '../presentation/presentable-bout';

/**
 * Ends the presentations that a save leaves out, after that save. The TVs hear a change on the bouts'
 * rows, and none on the Tournament's or the Event's: a TV on a healthy live link would keep the final on
 * its screen after the organiser turned the setting off.
 *
 * Best effort: the save stands, and every TV obeys it at its next read (`displayPresentationOf`), so a
 * failure here is logged and never refuses it.
 */
interface Log {
  warn: (message: string) => void;
}

/** A save that changes which bouts can be presented (ruling 1823). One that does not ends nothing. */
export async function endPresentationsOnChange(
  db: SupabaseClient,
  read: Record<string, unknown>,
  next: PresentationFrom | undefined,
  logger: Log,
): Promise<void> {
  if (next === undefined || next === read['presentation_from']) return;
  const id = String(read['id']);
  await endPresentationsLeftOut(db, ['id', id], `Tournament ${id}`, logger);
}

/** A save that ends the Event: nobody can press "Stop" there any more. */
export async function endPresentationsOfOverEvent(
  db: SupabaseClient,
  eventId: string,
  next: string | undefined,
  logger: Log,
): Promise<void> {
  if (!isOver(next)) return;
  await endPresentationsLeftOut(db, ['event_id', eventId], `Event ${eventId}`, logger);
}

/**
 * Which ones are left out, the owner of "presentable" says, over the rows as the save left them. THE
 * RACE, accepted: a press can land between this read and the write. It was asked the new setting, or no
 * TV draws its step.
 */
async function endPresentationsLeftOut(
  db: SupabaseClient,
  [column, value]: ['id' | 'event_id', string],
  whose: string,
  logger: Log,
): Promise<void> {
  const read = await db
    .from('matches')
    .select(`id,${PRESENTABLE_SELECT}`)
    .eq(`phases.tournaments.${column}`, value)
    .eq('status', 'scheduled')
    .not('presentation_step', 'is', null);
  const leftOut = ((read.data ?? []) as unknown as Array<Record<string, unknown>>)
    .filter((bout) => !presentableBoutOf(presentableInputOf(bout)).presentable)
    .map((bout) => bout['id']);
  const { error } =
    read.error || leftOut.length === 0
      ? read
      : await db.from('matches').update({ presentation_step: null }).in('id', leftOut);
  if (error) {
    logger.warn(`The presentations left out of ${whose} were not ended: ${databaseReason(error)}`);
  }
}
