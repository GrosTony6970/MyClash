import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import { applyReachable } from './directory-predicate';

/** What the Global Profiles import preview matches a file against: a live profile's names and number. */
export interface LiveProfileName extends Record<string, unknown> {
  id: string;
  given_name: string | null;
  family_name: string | null;
  display_name: string | null;
  hema_ratings_id: string | null;
}

/**
 * Every live profile (`applyReachable`), page after page by id (`readEveryRowById`): PostgREST can cut
 * one read at 1000 rows and says nothing. A refused page is `databaseFailed`, never a shorter list:
 * a profile left out is offered as "create" (closing review C-M1).
 */
export async function readEveryLiveProfileName(db: SupabaseClient): Promise<LiveProfileName[]> {
  try {
    const { rows } = await readEveryRowById<LiveProfileName>((after) => {
      const query = applyReachable(
        db
          .from('global_persons')
          .select('id, given_name, family_name, display_name, hema_ratings_id'),
      ).order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    return rows;
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed('the read of global_persons', err);
    throw err;
  }
}
