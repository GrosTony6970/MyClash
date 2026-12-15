import type { SupabaseClient } from '@supabase/supabase-js';
import { pairKey } from '@myclash/rules/scheduling';
import { databaseFailed } from '../../../common/database-failed';
import { READ_PAGE } from '../../../common/postgrest-in-list';
import {
  PageReadFailed,
  readEveryRowById,
  type PageAnswer,
} from '../../../common/read-every-row-by-id';

/**
 * The reads a pool round's draw acts on (S2 part 2, Task 11), each paged past PostgREST's cut of
 * 1000: a draw that kept apart only the first thousand pairs would say it kept them all apart.
 * Individual Tournaments only: a round's bouts name Registrations (0313).
 */

type Row = Record<string, unknown>;

async function everyRow(
  what: string,
  page: (after: string | undefined) => PromiseLike<PageAnswer<Row>>,
): Promise<Row[]> {
  try {
    return (await readEveryRowById<Row>(page)).rows;
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed(what, err);
    throw err;
  }
}

/** Each pair of Fighters that met in these phases' bouts (`pairKey`). */
export async function metPairsIn(
  db: SupabaseClient,
  phaseIds: readonly string[],
): Promise<Set<string>> {
  if (phaseIds.length === 0) return new Set();
  const rows = await everyRow('a paged read of matches', (after) => {
    const query = db
      .from('matches')
      .select('id, red_registration_id, blue_registration_id')
      .in('phase_id', [...phaseIds])
      .order('id', { ascending: true });
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
  const pairs = new Set<string>();
  for (const row of rows) {
    const [red, blue] = [row['red_registration_id'], row['blue_registration_id']];
    if (typeof red === 'string' && typeof blue === 'string') pairs.add(pairKey(red, blue));
  }
  return pairs;
}

/** The club of each Registration of the Tournament, whatever its status. */
export async function clubsOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<Map<string, string | null>> {
  const rows = await everyRow('a paged read of registrations', (after) => {
    const query = db
      .from('registrations')
      .select('id, persons(club_id)')
      .eq('tournament_id', tournamentId)
      .order('id', { ascending: true });
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
  return new Map(
    rows.map((row) => {
      const person = row['persons'] as { club_id?: string | null } | null;
      return [String(row['id']), person?.club_id ?? null];
    }),
  );
}
