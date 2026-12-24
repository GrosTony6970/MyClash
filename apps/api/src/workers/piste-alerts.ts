/**
 * piste-alerts.ts — the alerts that read a piste, by reader (rulings 1701 to 1703). Each reader has two for one
 * bout: the planned one, and "you are next". They know of each other by their ids in the queue, and they say
 * the same two things in their own words. The rules are the same for all (`alert-at-piste.ts`,
 * `next-told.ts`).
 */
import type { NoticeText } from '../modules/notifications/notice-texts/notice-texts';
import {
  followLate,
  followNext,
  matchLate,
  matchNext,
} from '../modules/notifications/notice-texts/piste-texts';
import { buildFollowNotificationJobId, buildNotificationJobId } from './notification-job-ids';
import type { NotificationKind, ScheduledNotificationJob } from './notification-scheduler.worker';

/** The names an alert is about: its words are chosen as it is sent, and it is queued with these. */
export interface AlertAbout {
  fighter?: string;
}

/** One reader's two alerts of one bout. */
export interface PisteAlert {
  planned: NotificationKind;
  next: NotificationKind;
  plannedId: (entityId: string, userId: string) => string;
  /** The piste is late: `before` bouts come first. */
  late: (piste: string | null, before: number, about: AlertAbout) => NoticeText;
  /** The bout, by its code, is the next one. */
  isNext: (piste: string | null, bout: string | null, about: AlertAbout) => NoticeText;
}

/** The Fighter's own. */
export const FIGHTERS_OWN: PisteAlert = {
  planned: 'match_starting',
  next: 'match_next',
  plannedId: (entityId, userId) => buildNotificationJobId('match_starting', entityId, userId),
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

const ALL = [FIGHTERS_OWN, FOLLOWERS];

/** The reader a job is for, when its alert reads the piste; undefined for every other notice. */
export const pisteAlertOf = ({ kind }: Pick<ScheduledNotificationJob, 'kind'>) =>
  ALL.find((alert) => alert.planned === kind || alert.next === kind);
