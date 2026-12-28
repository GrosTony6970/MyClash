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
 * A referee's duty (ruling 1703) reads the piste of the bout it opens with, until it has begun (`goesOn`). He is
 * told nothing while he works on that piste already (ruling 1709); who follows him is. A duty with no bout
 * placed, or on a piste alone, has no queue to read.
 *
 * It asks after `reasonToDrop` (public, still wanted), and a read that fails fails the job.
 */
import type { Queue } from 'bullmq';
import { roundCodeOrNull } from '../modules/matches/round-code.helper';
import type { NoticeText } from '../modules/notifications/notice-texts/notice-texts';
import type { SupabaseService } from '../modules/supabase/supabase.service';
import { ALERT_SENT, stillAsTold } from './duty-alert-rings';
import {
  type DutyNow,
  firstBoutOf,
  openingBoutOf,
  readDutyNow,
  refereesOfBouts,
} from './duty-at-piste';
import { nextStands, tellsNext, TOLD_LATE, TOLD_NEXT } from './next-told';
import { buildNotificationJobId } from './notification-job-ids';
import type { ScheduledNotificationJob } from './notification-scheduler.worker';
import { heldPlannedOf, type PisteAlert, pisteAlertOf } from './piste-alerts';
import { atHand, boutWaits, lateBy, nextUp } from './piste-queue';
import { type QueueBout, readBoutAtPiste, readPisteQueue } from './read-piste-queue';

interface Deps {
  db: SupabaseService['service'];
  queue: Pick<Queue, 'getJob'>;
}

/**
 * `say`: other words than the queued ones. `told`: by "you are next", so nothing is sent. `keep`: what the job
 * keeps of it, as the memory of what its reader knows.
 */
export type AtPiste =
  | { step: 'as_queued' }
  | { step: 'drop'; why: string }
  | { step: 'told'; keep: Partial<ScheduledNotificationJob> }
  | { step: 'say'; text: NoticeText; keep: Partial<ScheduledNotificationJob> };

const AS_QUEUED: AtPiste = { step: 'as_queued' };
const OVER: AtPiste = { step: 'drop', why: 'in play, over or gone' };
const NO_LONGER_NEXT: AtPiste = { step: 'drop', why: 'no longer next' };
const AT_WORK_THERE: AtPiste = { step: 'drop', why: 'at work on that piste' };

/** The bout an alert is about, and the duty it opens when it is a referee's. */
interface About {
  boutId: string;
  duty?: DutyNow;
  now: Date;
}

export async function alertAtPiste(
  deps: Deps,
  job: ScheduledNotificationJob,
  now: Date,
): Promise<AtPiste> {
  const alert = pisteAlertOf(job);
  if (!alert) return AS_QUEUED;
  const isNext = job.kind === alert.next;
  if (!alert.ofDuty) {
    const about = { boutId: job.entityId, now };
    return isNext ? nextMessage(deps, job, alert, about) : plannedAlert(deps, job, alert, about);
  }
  const duty = await readDutyNow(deps.db, job.entityId);
  const boutId = duty && openingBoutOf(duty.ring);
  if (isNext) {
    return boutId ? nextMessage(deps, job, alert, { boutId, duty, now }) : NO_LONGER_NEXT;
  }
  if (boutId) return plannedAlert(deps, job, alert, { boutId, duty, now });
  return duty ? goesOn(deps, job, alert, { duty, now }) : OVER;
}

/**
 * The planned alert of a duty that has begun, or that has no bout placed. It goes as it was queued, by its own
 * rules (rulings 221, 1073), but for a referee who is at work: "next" told him already of the bouts that are
 * left, and they have not moved since; or he is at the piste of the next one now (ruling 1709), told or not.
 */
async function goesOn(
  { db, queue }: Deps,
  { entityId, subject = entityId, userId }: ScheduledNotificationJob,
  alert: PisteAlert,
  { duty, now }: { duty: DutyNow; now: Date },
): Promise<AtPiste> {
  const { ring } = duty;
  const boutId = firstBoutOf(ring);
  if (!boutId) return ring.underWay ? OVER : AS_QUEUED;
  const next = await queue.getJob(buildNotificationJobId(alert.next, subject, userId));
  const told = next?.data as ScheduledNotificationJob | undefined;
  if (next?.returnvalue === ALERT_SENT && told?.boutStarts && told.toldNext) {
    // The bouts as "next" told them stay on the job: small moves that add up are measured from there.
    const { boutStarts, toldNext } = told;
    if (stillAsTold(boutStarts, ring)) {
      return { step: 'told', keep: { told: TOLD_NEXT, boutStarts, startsAt: toldNext.startsAt } };
    }
  }
  if (!alert.silentAtWork) return AS_QUEUED;
  const piste = (await readBoutAtPiste(db, boutId))?.piste;
  if (!piste) return AS_QUEUED;
  const bouts = await readPisteQueue(db, piste, now.toISOString());
  return (await worksThere(db, alert, duty, { bouts, now })) ? AT_WORK_THERE : AS_QUEUED;
}

async function plannedAlert(
  { db, queue }: Deps,
  { entityId, subject = entityId, userId, about = {} }: ScheduledNotificationJob,
  alert: PisteAlert,
  { boutId, duty, now }: About,
): Promise<AtPiste> {
  const found = await readBoutAtPiste(db, boutId);
  if (!found || !boutWaits(found.bout)) return OVER;
  const { bout, piste } = found;
  const startsAt = bout.scheduled_at;
  if (!piste || !startsAt) return AS_QUEUED;
  const next = await queue.getJob(buildNotificationJobId(alert.next, subject, userId));
  if (nextStands(next, { liceId: piste.id, startsAt, fighter: about.fighter })) {
    return { step: 'told', keep: { told: TOLD_NEXT } };
  }
  const bouts = await readPisteQueue(db, piste, startsAt);
  if (await worksThere(db, alert, duty, { bouts, now })) return AT_WORK_THERE;
  const before = lateBy(bouts, bout.id, now);
  if (before === 0) return AS_QUEUED;
  return { step: 'say', text: alert.late(piste.name, before, about), keep: { told: TOLD_LATE } };
}

async function nextMessage(
  { db, queue }: Deps,
  { entityId, subject = entityId, userId, about = {} }: ScheduledNotificationJob,
  alert: PisteAlert,
  { boutId, duty, now }: About,
): Promise<AtPiste> {
  const piste = (await readBoutAtPiste(db, boutId))?.piste;
  if (!piste) return NO_LONGER_NEXT;
  const bouts = await readPisteQueue(db, piste, now.toISOString());
  const next = nextUp(bouts, now, piste.zone);
  if (!next || next.bout.id !== boutId) return NO_LONGER_NEXT;
  if (await worksThere(db, alert, duty, { bouts, now })) return AT_WORK_THERE;
  const startsAt = String(next.bout.scheduled_at);
  const planned = await heldPlannedOf(queue, alert, subject, userId);
  if (!tellsNext(planned, { held: next.held, startsAt, now })) return NO_LONGER_NEXT;
  return {
    step: 'say',
    text: alert.isNext(piste.name, roundCodeOrNull(next.bout), about),
    keep: {
      toldNext: { liceId: piste.id, startsAt },
      ...(duty ? { boutStarts: duty.ring.boutStarts } : {}),
    },
  };
}

/** Does the referee of this duty work on this piste now? Never asked for who follows him. */
async function worksThere(
  db: Deps['db'],
  alert: PisteAlert,
  duty: DutyNow | undefined,
  { bouts, now }: { bouts: readonly QueueBout[]; now: Date },
): Promise<boolean> {
  const referee = duty?.duty.lead.person_id;
  if (!alert.silentAtWork || !referee) return false;
  const there = atHand(bouts, now).map((bout) => bout.id);
  return (await refereesOfBouts(db, there)).has(referee);
}
