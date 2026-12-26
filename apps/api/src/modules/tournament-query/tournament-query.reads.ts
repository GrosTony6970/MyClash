import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';

/** The query tools' views that can hold more rows than one answer, and the unique column of each. */
const KEY_OF = {
  vw_tournament_query_fighters: 'registration_id',
  vw_tournament_query_matches: 'match_id',
  vw_tournament_query_exchange_summary: 'match_id',
  vw_tournament_query_referees: 'assignment_id',
} as const;

/**
 * Every row of a query view where `column` is `id`, page after page in the order of the view's own key.
 * PostgREST can stop at 1000 rows and says nothing: a Tournament of 1200 Matches gave short counts and a
 * wrong ranking.
 */
export async function everyRowOf<T extends object>(
  client: SupabaseClient,
  view: keyof typeof KEY_OF,
  column: 'tournament_id' | 'event_id',
  id: string,
): Promise<T[]> {
  const key = KEY_OF[view];
  const { rows } = await pagedReadOrFault(`the read of ${view}`, () =>
    readEveryRowById(async (after) => {
      const page = client.from(view).select('*').eq(column, id).order(key);
      const { data, error } = await (after === undefined ? page : page.gt(key, after)).limit(
        READ_PAGE,
      );
      const read = (data ?? []) as Array<T & Record<string, unknown>>;
      return { data: read.map((row) => ({ ...row, id: row[key] })), error };
    }),
  );
  return rows;
}

/** What places a Match in a list. */
interface PlacedMatch {
  scheduled_at?: string | null;
  match_number_label?: string | null;
}

/**
 * The order the Matches are listed in: by planned time, those with none last, then by stored label
 * (zero-padded: `L1-P1-M02`). The pages come in the order of the ids, which says nothing to a reader,
 * and "the next Match of the lice" is the first of this list.
 */
export function inPlannedOrder<T extends PlacedMatch>(matches: T[]): T[] {
  const at = (match: T) => (match.scheduled_at ? Date.parse(match.scheduled_at) : Infinity);
  return [...matches].sort((a, b) => {
    const [one, other] = [at(a), at(b)];
    if (one !== other) return one < other ? -1 : 1;
    return (a.match_number_label ?? '').localeCompare(b.match_number_label ?? '');
  });
}
