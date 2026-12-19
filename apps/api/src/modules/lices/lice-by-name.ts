/**
 * lice-by-name.ts — an Event's pistes by name, the one owner of how Claude's tools and drafts
 * compare piste names (slice S4, review M2; ruling 1057 choice 2). Marie says "Piste 2"; a piste
 * stored as " piste 2 " or "Pïste 2" is the same name: case, accents and the spaces around it
 * folded away. Claude names pistes by name, so through Claude an Event never gets two pistes of
 * one name: the draft that adds pistes refuses a name the Event has or one given twice.
 * MyClash's own forms are unchanged.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { fold } from '../../common/fold';

/** The key two piste names are compared by: equal keys are one name. */
export const liceNameKey = (name: string): string => fold(name.trim());

/** One of the Event's pistes, as the name checks read it. */
export interface EventPiste {
  id: string;
  name: string;
}

export const EVENT_PISTES_SELECT = 'id, name';

/** The Event's pistes, in the board's order. A failed read throws. */
export async function readEventPistes(db: SupabaseClient, eventId: string): Promise<EventPiste[]> {
  const { data, error } = await db
    .from('lices')
    .select(EVENT_PISTES_SELECT)
    .eq('event_id', eventId)
    .order('sort_order', { ascending: true });
  if (error) throw databaseFailed('the read of lices', error);
  return (data ?? []) as unknown as EventPiste[];
}
