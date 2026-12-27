/**
 * referees-of-bouts.ts — who refereed which bouts, in which role (ruling 1069): the one source of every
 * number about referees (an Event's statistics, a referee's career and who worked beside them, who
 * referees now, the pay).
 *
 * A duty is stored on a bout, on a whole Pool or on a piste, and a bout's crew is read role by role
 * (`winningAssignmentRows`). So a duty on a Pool counts each bout of it, a bout given to somebody else
 * counts for that one only, and nobody counts twice on one bout in one role, however many rows say it.
 *
 * Every read is paged by id: PostgREST can cut a read at 1000 rows and says nothing.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { inListChunks } from '../../common/postgrest-in-list';
import { type PieceQuery, readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { winningAssignmentRows } from './resolve-match-referees';

type Db = Pick<SupabaseClient, 'from'>;

/** A duty, as stored. */
export interface StoredDuty extends Record<string, unknown> {
  id: string;
  person_id: string;
  scope_type: string;
  role: string | null;
  match_id: string | null;
  pool_id: string | null;
  lice_id: string | null;
}

/** What says which duties a bout has. */
export interface PlacedBout extends Record<string, unknown> {
  id: string;
  pool_id: string | null;
  lice_id: string | null;
}

/** One person who refereed one bout in one role. */
export interface RefereedBout<Bout> {
  bout: Bout;
  personId: string;
  role: string | null;
}

/** Whose duties: these people's, or every duty of this Event. */
export interface DutiesAsked {
  column: 'person_id' | 'event_id';
  ids: readonly string[];
  /** Asked by person: only their duties at these Events, and not a whole career. */
  eventIds?: readonly string[];
}

/** The three ways a duty reaches a bout: its column, and the bout's. */
const REACHES = [
  { duty: 'match_id', bout: 'id' },
  { duty: 'pool_id', bout: 'pool_id' },
  { duty: 'lice_id', bout: 'lice_id' },
] as const;
type BoutColumn = (typeof REACHES)[number]['bout'];

const idsOf = (rows: readonly Record<string, unknown>[], column: string): string[] => [
  ...new Set(rows.map((row) => row[column]).filter((id): id is string => typeof id === 'string')),
];

const dutiesIn = (
  db: Db,
  column: string,
  ids: readonly string[],
  eventIds?: string[],
): Promise<StoredDuty[]> =>
  readEveryRowOfListOrFault<StoredDuty>('the read of referee_assignments', ids, (piece) => {
    const duties = db
      .from('referee_assignments')
      .select('id, person_id, scope_type, role, pool_id, lice_id, match_id')
      .in(column, piece);
    return eventIds ? duties.in('event_id', eventIds) : duties;
  });

/** The duties asked for. A club night each week makes a long list of Events: it is cut into pieces too. */
async function dutiesOf(db: Db, { column, ids, eventIds }: DutiesAsked): Promise<StoredDuty[]> {
  if (!eventIds) return dutiesIn(db, column, ids);
  const duties: StoredDuty[] = [];
  for (const piece of inListChunks(eventIds))
    duties.push(...(await dutiesIn(db, column, ids, piece)));
  return duties;
}

/** Who refereed each of these bouts, bout by bout. Pure. */
export function refereesByBout<Bout extends PlacedBout>(
  duties: readonly StoredDuty[],
  bouts: readonly Bout[],
): RefereedBout<Bout>[] {
  const byPlace = new Map<string, StoredDuty[]>();
  for (const duty of duties) {
    const place = `${duty.scope_type}:${duty.match_id ?? duty.pool_id ?? duty.lice_id}`;
    byPlace.set(place, [...(byPlace.get(place) ?? []), duty]);
  }
  return bouts.flatMap((bout) => {
    const rows = [`match:${bout.id}`, `pool:${bout.pool_id}`, `lice:${bout.lice_id}`]
      .flatMap((place) => byPlace.get(place) ?? [])
      .map((duty) => ({
        scopeType: duty.scope_type,
        matchId: duty.match_id,
        poolId: duty.pool_id,
        liceId: duty.lice_id,
        role: duty.role,
        personId: duty.person_id,
      }));
    const target = { matchId: bout.id, poolId: bout.pool_id, liceId: bout.lice_id };
    const crew = new Map(
      winningAssignmentRows(rows, target).map(({ personId, role }) => [
        `${personId}|${role ?? ''}`,
        { bout, personId, role },
      ]),
    );
    return [...crew.values()];
  });
}

/**
 * Who refereed each bout the duties of these people, or of this Event, reach. `boutsBy` is the read of
 * the bouts by one of their columns, with the caller's own select and filters: which bouts count is the
 * caller's. Asked by person, everybody else on those bouts is answered too, for a bout of a Pool may be
 * somebody else's, and to say who worked together.
 */
export async function refereesOfBouts<Bout extends PlacedBout>(
  db: Db,
  of: DutiesAsked,
  boutsBy: (column: BoutColumn, piece: string[]) => ReturnType<PieceQuery>,
): Promise<RefereedBout<Bout>[]> {
  const asked = await dutiesOf(db, of);
  // Each bout once: a duty on it and one on its Pool both reach it.
  const bouts = new Map<string, Bout>();
  for (const { duty, bout } of REACHES) {
    const read = await readEveryRowOfListOrFault<Bout>(
      'the read of matches',
      idsOf(asked, duty),
      (piece) => boutsBy(bout, piece),
    );
    for (const row of read) bouts.set(row.id, row);
  }
  const each = [...bouts.values()];
  // The duties of an Event are all there: a bout has none of another Event.
  if (of.column === 'event_id') return refereesByBout(asked, each);

  const duties: StoredDuty[] = [];
  for (const { duty, bout } of REACHES)
    duties.push(...(await dutiesIn(db, duty, idsOf(each, bout))));
  return refereesByBout(duties, each);
}
