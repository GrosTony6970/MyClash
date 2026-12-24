/**
 * duty-at-piste.ts — a referee's duty as the alerts that read a piste see it (ruling 1703). A duty on a Pool, a
 * Swiss round or a bracket bout OPENS with its earliest placed bout that waits, on that bout's piste. Until
 * somebody comes to one of its bouts, the duty's alerts follow the piste as a Fighter's do. One that has begun
 * keeps its own rules (`duty-alert-rings.ts`).
 *
 * Only locked duties: an unlocked board is being planned again, and tells nobody (ruling 220). A read that fails
 * throws.
 */
import { databaseReason, OwnWordsError } from '../common/log-reason';
import {
  lockedDutiesOfBouts,
  LOCKED_DUTY_COLUMNS,
  type LockedDuty,
} from '../modules/notifications/duties-of-bouts';
import { type DutyGroup, groupAlertDuties, lockedRowsOfDuty } from '../modules/referees/duty-units';
import { readDutyStarts } from '../modules/schedule/duty-starts';
import type { SupabaseService } from '../modules/supabase/supabase.service';
import { type DutyRing, ringOf } from './duty-alert-rings';

type Db = SupabaseService['service'];

/** A duty, with where its bouts stand. */
export interface DutyNow {
  duty: DutyGroup<LockedDuty>;
  ring: DutyRing<LockedDuty>;
}

/** Where the bouts of these duties stand; a duty with no live bout is left out. */
async function asTheyStand(db: Db, rows: readonly LockedDuty[]): Promise<DutyNow[]> {
  const duties = groupAlertDuties(rows);
  const starts = await readDutyStarts(
    db,
    rows.map((row) => ({ id: row.id, matchId: row.match_id, poolId: row.pool_id })),
  );
  return duties.flatMap((duty) => {
    const ring = ringOf(duty.live, starts);
    return ring ? [{ duty, ring }] : [];
  });
}

/**
 * The earliest placed bout of the duty that waits; null when none does. Of two at one start, on two pistes, the lowest
 * id: every door picks the same one, so one piste alone tells him. Named, not closed: two placed at one start on
 * ONE piste, where the queue may take the other one first; he then gets his planned ring alone.
 */
export function firstBoutOf({ next, waiting, boutStarts }: DutyNow['ring']): string | null {
  if (!next) return null;
  const at = Date.parse(next);
  return [...waiting].sort().find((id) => Date.parse(boutStarts[id] ?? '') === at) ?? null;
}

/** The bout this duty opens with; null once it has begun. */
export const openingBoutOf = (ring: DutyNow['ring']): string | null =>
  ring.begun ? null : firstBoutOf(ring);

/** The locked duties that open with this bout. */
export async function dutiesOpenedBy(db: Db, boutId: string): Promise<DutyNow[]> {
  const rows = new Map((await lockedDutiesOfBouts(db, [boutId])).map((row) => [row.id, row]));
  if (rows.size === 0) return [];
  const duties = await asTheyStand(db, [...rows.values()]);
  return duties.filter(({ ring }) => openingBoutOf(ring) === boutId);
}

/** The profiles that referee these bouts: each one's own crew, or its Pool's. */
export async function refereesOfBouts(db: Db, boutIds: readonly string[]): Promise<Set<string>> {
  if (boutIds.length === 0) return new Set();
  const rows = await lockedDutiesOfBouts(db, boutIds);
  // The read brings the crews of the bouts beside them too.
  const theirs = rows.filter((row) => row.pool_id || boutIds.includes(row.match_id ?? ''));
  return new Set(theirs.flatMap((row) => row.person_id ?? []));
}

/** The duty this row is of, whichever row, as it stands; null when it is gone or has no live bout. */
export async function readDutyNow(db: Db, rowId: string): Promise<DutyNow | null> {
  const { data, error } = await db
    .from('referee_assignments')
    .select(LOCKED_DUTY_COLUMNS)
    .eq('id', rowId)
    .maybeSingle();
  if (error) {
    throw new OwnWordsError(
      `alert referee duty at its piste read failed: ${databaseReason(error)}`,
    );
  }
  if (!data) return null;
  const rows = await lockedRowsOfDuty(db, data as unknown as LockedDuty, LOCKED_DUTY_COLUMNS);
  return (await asTheyStand(db, rows))[0] ?? null;
}
