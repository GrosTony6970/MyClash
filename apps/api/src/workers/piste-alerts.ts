/**
 * piste-alerts.ts — the alerts that read a piste, by reader (rulings 1701 to 1703). Each reader has two for one
 * bout: the planned one, and "you are next". They know of each other by their ids in the queue, and they say
 * the same two things in their own words. The rules are the same for all (`alert-at-piste.ts`,
 * `next-told.ts`).
 */
import type { Queue } from 'bullmq';
import type { NoticeText } from '../modules/notifications/notice-texts/notice-texts';
import {
  followLate,
  followNext,
  followRefereeLate,
  followRefereeNext,
  matchLate,
  matchNext,
  refereeLate,
  refereeNext,
} from '../modules/notifications/notice-texts/piste-texts';
import { ALERT_SENT, toldByMessage } from './duty-alert-rings';
import type { HeldPlanned } from './next-told';
import {
  buildFollowNotificationJobId,
  buildFollowRefereeJobId,
  buildNotificationJobId,
} from './notification-job-ids';
import type { NotificationKind, ScheduledNotificationJob } from './notification-scheduler.worker';

/** The names an alert is about: its words are chosen as it is sent, and it is queued with these. */
export interface AlertAbout {
  fighter?: string;
  referee?: string;
  /** The role's name, never the id a duty stores. */
  role?: string | null;
  /** The code of the bout of a duty that has one bout. */
  bout?: string | null;
}

/**
 * One reader's two alerts of one bout, or of one duty: `subject` is the bout, or the duty (`dutyAlertKey`),
 * whatever rows hold it.
 */
export interface PisteAlert {
  planned: NotificationKind;
  next: NotificationKind;
  plannedId: (subject: string, userId: string) => string;
  /** About a referee's duty: its piste is that of the bout it opens with (`duty-at-piste.ts`). */
  ofDuty?: true;
  /** Nothing is said to a referee who works on that piste already (ruling 1709). */
  silentAtWork?: true;
  /** The message that the duty moved, which can take the planned alert's place (ruling K2). */
  movedId?: (subject: string, userId: string) => string;
  /** The piste is late: `before` bouts come first. */
  late: (piste: string | null, before: number, about: AlertAbout) => NoticeText;
  /** The bout, by its code, is the next one. */
  isNext: (piste: string | null, bout: string | null, about: AlertAbout) => NoticeText;
}

/** The Fighter's own. */
export const FIGHTERS_OWN: PisteAlert = {
  planned: 'match_starting',
  next: 'match_next',
  plannedId: (subject, userId) => buildNotificationJobId('match_starting', subject, userId),
  late: matchLate,
  isNext: matchNext,
};

/** That of a follower of one of the Fighters. */
export const FOLLOWERS: PisteAlert = {
  planned: 'follow_match_starting',
  next: 'follow_match_next',
  plannedId: buildFollowNotificationJobId,
  late: (piste, before, { fighter }) => followLate(fighter, piste, before),
  isNext: (piste, bout, { fighter }) => followNext(fighter, piste, bout),
};

/** The referee's own. */
export const REFEREES_OWN: PisteAlert = {
  planned: 'referee_starting',
  next: 'referee_next',
  plannedId: (subject, userId) => buildNotificationJobId('referee_starting', subject, userId),
  ofDuty: true,
  silentAtWork: true,
  movedId: (subject, userId) => buildNotificationJobId('referee_duty_moved', subject, userId),
  late: (piste, before, { role, bout }) => refereeLate({ role, bout, piste, before }),
  isNext: (piste, _, { role, bout }) => refereeNext({ role, bout, piste }),
};

/** That of a follower of the referee. */
export const REFEREES_FOLLOWERS: PisteAlert = {
  planned: 'follow_referee_starting',
  next: 'follow_referee_next',
  plannedId: buildFollowRefereeJobId,
  ofDuty: true,
  late: (piste, before, { referee, bout }) => followRefereeLate({ referee, bout, piste, before }),
  isNext: (piste, _, { referee, bout }) => followRefereeNext(referee, piste, bout),
};

const ALL = [FIGHTERS_OWN, FOLLOWERS, REFEREES_OWN, REFEREES_FOLLOWERS];

/**
 * What the queue holds of this reader's planned alert. When the message that his duty moved took its place, it
 * is that message, as if the alert had said "starts soon" for the start it told: one ring, not two.
 */
export async function heldPlannedOf(
  queue: Pick<Queue, 'getJob'>,
  alert: PisteAlert,
  subject: string,
  userId: string,
): Promise<HeldPlanned | null> {
  const planned = await queue.getJob(alert.plannedId(subject, userId));
  if (planned || !alert.movedId) return planned ?? null;
  const moved = toldByMessage(await queue.getJob(alert.movedId(subject, userId)));
  return moved
    ? { returnvalue: ALERT_SENT, finishedOn: moved.at, data: { startsAt: moved.startsAt } }
    : null;
}

/** The reader a job is for, when its alert reads the piste; undefined for every other notice. */
export const pisteAlertOf = ({ kind }: Pick<ScheduledNotificationJob, 'kind'>) =>
  ALL.find((alert) => alert.planned === kind || alert.next === kind);
