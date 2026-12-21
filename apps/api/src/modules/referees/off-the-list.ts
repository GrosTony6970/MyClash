/**
 * off-the-list.ts — somebody who has refereed stays on the Event's referee list (ruling 1066).
 *
 * `hasRefereed` is one question with one answer at every door that would drop a duty: taking somebody
 * off the list, and the force-delete of a person. A duty on a whole Pool is read through its bouts: it
 * counts once one of them has started, unless somebody else holds that role on it, whose row hides the
 * Pool's (`winningAssignmentRows`). `remove_event_referee` (0339) asks the same question in its
 * transaction, so a bout that starts between the check and the write keeps its referee.
 */
import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { FOUGHT_STATUSES } from '../matches/fought-match';
import { dutiesByUnit, type DutyOfUnit } from './duty-units';
import { isRefereeBoardLocked, refereeBoardLocked } from './referee-lock';

type Db = Pick<SupabaseClient, 'from' | 'rpc'>;

export function refereeHasRefereed(): ConflictException {
  return new ConflictException({
    code: 'referee_has_refereed',
    message:
      'This referee has refereed a bout that has started: they stay on the list, with their assignments.',
  });
}

type DutyRow = DutyOfUnit & Record<string, unknown>;

/** The person's Pool and bout duties in the Event, every page. */
const dutiesOfPerson = (db: Db, eventId: string, personId: string): Promise<DutyRow[]> =>
  readEveryRowOfListOrFault<DutyRow>(
    'the read of referee_assignments',
    ['pool', 'match'],
    (scopes) =>
      db
        .from('referee_assignments')
        .select('id, person_id, pool_id, match_id, role')
        .eq('event_id', eventId)
        .eq('person_id', personId)
        .in('scope_type', scopes),
  );

/** The bouts that have started or ended among these, by their own id or by their Pool's. */
const startedBouts = (db: Db, column: 'id' | 'pool_id', ids: readonly string[]) =>
  readEveryRowOfListOrFault<{ id: string; pool_id: string | null }>(
    'the read of matches',
    ids,
    (piece) =>
      db
        .from('matches')
        .select('id, pool_id')
        .in(column, piece)
        .in('status', [...FOUGHT_STATUSES]),
  );

const present = (ids: ReadonlyArray<string | null>): string[] => [
  ...new Set(ids.filter((id): id is string => id !== null)),
];

/** Whether the person (a Global Person) holds a duty on a bout that has started or ended. */
export async function hasRefereed(db: Db, eventId: string, personId: string): Promise<boolean> {
  const duties = await dutiesOfPerson(db, eventId, personId);
  const own = await startedBouts(db, 'id', present(duties.map((duty) => duty.match_id)));
  if (own.length > 0) return true;

  const bouts = await startedBouts(db, 'pool_id', present(duties.map((duty) => duty.pool_id)));
  if (bouts.length === 0) return false;
  const others = await readEveryRowOfListOrFault<DutyRow>(
    'the read of referee_assignments',
    bouts.map((bout) => bout.id),
    (piece) =>
      db
        .from('referee_assignments')
        .select('id, person_id, pool_id, match_id, role')
        .eq('event_id', eventId)
        .in('match_id', piece),
  );
  return duties.some((duty) =>
    bouts.some(
      (bout) =>
        bout.pool_id === duty.pool_id &&
        !others.some((other) => other.match_id === bout.id && other.role === duty.role),
    ),
  );
}

/**
 * What taking the person off the list would do, asked before anything is written: how many duties go,
 * as people count them (`duty-units.ts`). Refuses as the write does.
 */
export async function checkRemoval(
  db: Db,
  eventId: string,
  personId: string,
): Promise<{ duties: number }> {
  if (await hasRefereed(db, eventId, personId)) throw refereeHasRefereed();
  const rows = await dutiesOfPerson(db, eventId, personId);
  if (rows.length > 0 && (await isRefereeBoardLocked(db, eventId))) throw refereeBoardLocked();
  return { duties: (await dutiesByUnit(db, rows)).length };
}

/** The one call of `remove_event_referee`: the duties and the list row, or a 409 and nothing. */
export async function removeFromList(db: Db, eventId: string, personId: string): Promise<void> {
  const { data, error } = await db.rpc('remove_event_referee', {
    p_event_id: eventId,
    p_person_id: personId,
  });
  if (error) throw databaseFailed('the call of remove_event_referee', error);
  if (data === 'done') return;
  if (data === 'has_refereed') throw refereeHasRefereed();
  if (data === 'locked') throw refereeBoardLocked();
  throw new Error(`remove_event_referee answered an unknown word: ${JSON.stringify(data)}`);
}
