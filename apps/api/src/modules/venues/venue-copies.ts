/**
 * venue-copies.ts — the pistes a venue's link copies into an Event, the one owner of the rule
 * (slice S4, review m3). `VenuesService.seedLices` copies what it answers, and Claude's venue
 * draft (`link_venue`) shows the same list and asks it again at Apply.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

/** A piste of a venue's catalogue, as a link copies it. */
export interface CataloguePiste {
  name: string;
  sort_order: number | null;
}

/**
 * The pistes linking `venue` to the Event copies, in the catalogue's order: none when the venue
 * hosts no Tournament, when the Event has a piste of the venue already (it was copied once), or
 * when the catalogue is empty. A failed read throws: read as "none yet", the catalogue would be
 * copied a second time.
 */
export async function venueCopies(
  db: SupabaseClient,
  eventId: string,
  venue: { id: string; hostsTournament: boolean },
): Promise<CataloguePiste[]> {
  if (!venue.hostsTournament) return [];
  const { count: existing, error: existingErr } = await db
    .from('lices')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .eq('venue_id', venue.id);
  if (existingErr) throw databaseFailed('the read of lices', existingErr);
  if ((existing ?? 0) > 0) return [];
  const { data: catalogue, error: catalogueErr } = await db
    .from('venue_lices')
    .select('name, sort_order')
    .eq('venue_id', venue.id)
    // A fixed order (ruling 1057, review m1): two catalogue pistes may share a sort order (0 by
    // default), and the venue draft compares its copies in order at Apply.
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });
  if (catalogueErr) throw databaseFailed('the read of venue_lices', catalogueErr);
  return (catalogue ?? []) as CataloguePiste[];
}
