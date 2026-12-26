/**
 * event-roster.ts — who is on an Event's roster, as the duplicate rule reads it: for the import and
 * the people Claude adds (`PersonsService.saveRows`), the preview of each (`previewImport`,
 * `people-preview.ts`) and the manual add's name check. Read whole, page after page by id: PostgREST
 * can cut one read at 1000 rows and says nothing, and a person past the cut was added a second time by
 * the next import.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';

/** One person of the roster: the address and the name the duplicate rule compares. */
export type RosterRow = {
  id: string;
  email: string | null;
  given_name: string;
  family_name: string;
};

export const EVENT_ROSTER_SELECT = 'id, email, given_name, family_name';

/**
 * Every person of the Event. A failed page throws, never a shorter list: read as an empty roster,
 * it would import everybody on it a second time.
 */
export async function readEventRoster(db: SupabaseClient, eventId: string): Promise<RosterRow[]> {
  const { rows } = await pagedReadOrFault('the read of persons', () =>
    readEveryRowById<RosterRow>((after) => {
      const query = db
        .from('persons')
        .select(EVENT_ROSTER_SELECT)
        .eq('event_id', eventId)
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows;
}
