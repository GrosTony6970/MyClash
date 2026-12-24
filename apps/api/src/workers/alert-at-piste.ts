/**
 * alert-at-piste.ts — what an alert that reads its piste does when its minute comes: the Fighter's own, and
 * those of who follows her (`piste-alerts.ts`). Told here for Alice, the Fighter.
 *
 * The planned alert (rulings 1701, 1702). The plan says 11:00, and Alice's phone is to ring at 10:50:
 * - her bout is being fought, is over or is gone: nothing is sent;
 * - "You are next" told her already, and still holds (`nextStands`): nothing more is sent;
 * - the piste is late (`lateBy`): she is told so, with the count of bouts before hers;
 * - otherwise she reads the words that were queued, as on any piste that is on time.
 *
 * "You are next" (`next-on-piste.service.ts`). The piste is read once more: the message goes only while her
 * bout is still the next one, with the piste and the bout as they are named now.
 *
 * It asks after `reasonToDrop` (public, still wanted), and a read that fails fails the job.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Queue } from 'bullmq';
import { roundCodeOrNull } from '../modules/matches/round-code.helper';
import type { NoticeText } from '../modules/notifications/notice-texts/notice-texts';
import { nextStands, tellsNext, TOLD_LATE } from './next-told';
import { buildNotificationJobId } from './notification-job-ids';
import type { ScheduledNotificationJob } from './notification-scheduler.worker';
import { type PisteAlert, pisteAlertOf } from './piste-alerts';
import { boutWaits, lateBy, nextUp } from './piste-queue';
import { readBoutAtPiste, readPisteQueue } from './read-piste-queue';

interface Deps {
  db: Pick<SupabaseClient, 'from'>;
  queue: Pick<Queue, 'getJob'>;
}

/** `say`: other words than the queued ones, and what the job keeps of them. `told`: by "You are next". */
export type AtPiste =
  | { step: 'as_queued' | 'told' }
  | { step: 'drop'; why: string }
  | { step: 'say'; text: NoticeText; keep: Partial<ScheduledNotificationJob> };

const AS_QUEUED: AtPiste = { step: 'as_queued' };
const NO_LONGER_NEXT: AtPiste = { step: 'drop', why: 'no longer next' };

export async function alertAtPiste(
  deps: Deps,
  job: ScheduledNotificationJob,
  now: Date,
): Promise<AtPiste> {
  const alert = pisteAlertOf(job);
  if (!alert) return AS_QUEUED;
  return job.kind === alert.next
    ? nextMessage(deps, job, alert, now)
    : plannedAlert(deps, job, alert, now);
}

async function plannedAlert(
  { db, queue }: Deps,
  { entityId, userId, about = {} }: ScheduledNotificationJob,
  alert: PisteAlert,
  now: Date,
): Promise<AtPiste> {
  const found = await readBoutAtPiste(db, entityId);
  if (!found || !boutWaits(found.bout)) return { step: 'drop', why: 'in play, over or gone' };
  const { bout, piste } = found;
  const startsAt = bout.scheduled_at;
  if (!piste || !startsAt) return AS_QUEUED;
  const next = await queue.getJob(buildNotificationJobId(alert.next, bout.id, userId));
  if (nextStands(next, { liceId: piste.id, startsAt, fighter: about.fighter }))
    return { step: 'told' };
  const before = lateBy(await readPisteQueue(db, piste, startsAt), bout.id, now);
  if (before === 0) return AS_QUEUED;
  return { step: 'say', text: alert.late(piste.name, before, about), keep: { told: TOLD_LATE } };
}

async function nextMessage(
  { db, queue }: Deps,
  { entityId, userId, about = {} }: ScheduledNotificationJob,
  alert: PisteAlert,
  now: Date,
): Promise<AtPiste> {
  const piste = (await readBoutAtPiste(db, entityId))?.piste;
  if (!piste) return NO_LONGER_NEXT;
  const next = nextUp(await readPisteQueue(db, piste, now.toISOString()), now);
  if (!next || next.bout.id !== entityId) return NO_LONGER_NEXT;
  const startsAt = String(next.bout.scheduled_at);
  const planned = await queue.getJob(alert.plannedId(entityId, userId));
  if (!tellsNext(planned, { held: next.held, startsAt, now })) return NO_LONGER_NEXT;
  return {
    step: 'say',
    text: alert.isNext(piste.name, roundCodeOrNull(next.bout), about),
    keep: { toldNext: { liceId: piste.id, startsAt } },
  };
}
