import type { SupabaseClient } from '@supabase/supabase-js';
import { pairKey } from '@myclash/rules/scheduling';
import { databaseFailed } from '../../../common/database-failed';
import type { EntrantKind } from '../../events/tournament-kind';
import { poolEntrantColumns } from '../pool-entrant';
import { READ_PAGE } from '../../../common/postgrest-in-list';
import {
  PageReadFailed,
  readEveryRowById,
  type PageAnswer,
} from '../../../common/read-every-row-by-id';

/**
 * The reads a pool round's draw acts on (S2 part 2, Task 11), each paged past PostgREST's cut of
 * 1000: a draw that kept apart only the first thousand pairs would say it kept them all apart.
 * Both kinds since 0327 (ruling 1427): a round's bouts name Registrations, or teams.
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

/** Each pair of entrants that met in these phases' bouts (`pairKey`), in the kind's columns. */
export async function metPairsIn(
  db: SupabaseClient,
  phaseIds: readonly string[],
  kind: EntrantKind,
): Promise<Set<string>> {
  if (phaseIds.length === 0) return new Set();
  const { red: redColumn, blue: blueColumn } = poolEntrantColumns(kind);
  const rows = await everyRow('a paged read of matches', (after) => {
    const query = db
      .from('matches')
      .select(`id, ${redColumn}, ${blueColumn}`)
      .in('phase_id', [...phaseIds])
      .order('id', { ascending: true });
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
  const pairs = new Set<string>();
  for (const row of rows) {
    const [red, blue] = [row[redColumn], row[blueColumn]];
    if (typeof red === 'string' && typeof blue === 'string') pairs.add(pairKey(red, blue));
  }
  return pairs;
}

/**
 * The club of each Registration of the Tournament, whatever its status. A team has no club
 * (`teams` holds none, 0281): a team Tournament's draw keeps no club apart, and reads nothing.
 */
export async function clubsOf(
  db: SupabaseClient,
  tournamentId: string,
  kind: EntrantKind,
): Promise<Map<string, string | null>> {
  if (kind === 'team') return new Map();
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
