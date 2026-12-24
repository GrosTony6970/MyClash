/**
 * alert-at-piste.ts — what a bout's planned alert does when its minute comes (rulings 1701, 1702).
 *
 * The plan says 11:00, and Alice's phone is to ring at 10:50. The piste is read at that minute:
 * - her bout is being fought, is over or is gone: nothing is sent;
 * - the piste is late (`lateBy`): she is told so, with the count of bouts before hers;
 * - otherwise she reads the words that were queued, as on any piste that is on time.
 *
 * It asks after `reasonToDrop` (public, still wanted), and a read that fails fails the job.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { NoticeText } from '../modules/notifications/notice-texts/notice-texts';
import { matchLate } from '../modules/notifications/notice-texts/piste-texts';
import type { ScheduledNotificationJob } from './notification-scheduler.worker';
import { boutWaits, lateBy } from './piste-queue';
import { readBoutAtPiste, readPisteQueue } from './read-piste-queue';

/** What a planned alert said in place of its own words: kept on the job (`told`). */
export const TOLD_LATE = 'late';

export type AtPiste = { step: 'as_queued' | 'drop' } | { step: 'late'; text: NoticeText };

const AS_QUEUED: AtPiste = { step: 'as_queued' };

export async function alertAtPiste(
  db: Pick<SupabaseClient, 'from'>,
  job: ScheduledNotificationJob,
  now: Date,
): Promise<AtPiste> {
  if (job.kind !== 'match_starting') return AS_QUEUED;
  const found = await readBoutAtPiste(db, job.entityId);
  if (!found || !boutWaits(found.bout)) return { step: 'drop' };
  const { bout, piste } = found;
  if (!piste || !bout.scheduled_at) return AS_QUEUED;
  const before = lateBy(await readPisteQueue(db, piste, bout.scheduled_at), bout.id, now);
  return before > 0 ? { step: 'late', text: matchLate(piste.name, before) } : AS_QUEUED;
}
