import { Injectable, Logger } from '@nestjs/common';
import { fetchRefereeSkillIndex } from '../modules/matches/referee-assignment-index';
import { ROUND_CODE_INPUTS, roundCodeOrNull } from '../modules/matches/round-code.helper';
import {
  dutyAlertKey,
  DUTY_BOUT_COLUMNS,
  type DutyGroup,
  groupAlertDuties,
  lockedRowsOfDuty,
} from '../modules/referees/duty-units';
import { ConfigService } from '@nestjs/config';
import { InjectQueue, Processor } from '@nestjs/bullmq';
import type { Job, Queue } from 'bullmq';
import { SentryReportingWorkerHost } from './sentry-reporting-worker-host';
import * as webPush from 'web-push';
import { MailService } from '../modules/mail/mail.service';
import { accountEmails } from '../modules/notifications/account-emails';
import {
  matchStarting,
  refereeStarting,
  workshopStarting,
} from '../modules/notifications/notice-texts/notice-texts';
import type { BoutStarts } from '../modules/schedule/duty-moves';
import { readDutyStarts, type DutyStart } from '../modules/schedule/duty-starts';
import { SupabaseService } from '../modules/supabase/supabase.service';
import { alertAtPiste, type AtPiste } from './alert-at-piste';
import { isStillWanted } from './alert-still-wanted';
import { isPublicAlert } from './alert-visibility';
import {
  ALERT_DROPPED,
  ALERT_KEPT,
  ALERT_SENT,
  dutyAlertStep,
  hasFired,
  namedDuties,
  ringOf,
  toldByMessage,
  type AlertOutcome,
  type DutyRing,
  type MessageTold,
} from './duty-alert-rings';
import { dutyAsItStands, moveDelayMs, moveOf, type DutyMove } from './duty-move-notice';
import type { NextTold } from './next-told';
import { buildNotificationJobId } from './notification-job-ids';
import type { AlertAbout } from './piste-alerts';
import { ringPhones } from './push-delivery';
import { databaseReason, logReason } from '../common/log-reason';
import {
  asItStands,
  readMovedSession,
  samePlace,
  WORKSHOP_MOVE_SETTLE_MS,
  type SessionPlace,
} from './workshop-move-notice';
import { reportDatabaseFault } from '../common/database-failed';

export const NOTIFICATION_QUEUE = 'notification-scheduler';
export const NOTIFICATION_SEND_JOB = 'send';

/**
 * A moved duty's message and its reminder due within this of each other ring together: the message goes alone
 * (`inPlaceOfTheReminder`). Both are set by one retime, from one clock, a few milliseconds apart.
 */
const TOGETHER_MS = 60_000;

/** The planned alerts whose job stays a day once it fired: what they told is read again. */
const KEPT_ONCE_FIRED: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  'match_starting',
  'referee_starting',
]);

export type ScheduledNotificationKind =
  | 'match_starting'
  | 'workshop_starting'
  | 'referee_starting'
  // Sent once the moves stop, not at a start: `workshop-move-notice.ts`.
  | 'workshop_moved'
  // The same for a referee's bouts: `duty-move-notice.ts` (ruling 1073).
  | 'referee_duty_moved'
  // FightBook (slice 6): both fighters of an agreed spar with a time, 10 minutes before it.
  | 'spar_starting';

export type ImmediateNotificationKind =
  // "You are next on Piste 2": sent when the piste moves on, not at a time (`next-on-piste.service.ts`).
  | 'match_next'
  // The same to who follows one of the Fighters.
  | 'follow_match_next'
  // "Your duty is next on Piste 2", to a referee whose duty opens with that bout, and to who follows him.
  | 'referee_next'
  | 'follow_referee_next'
  | 'assignment_changed'
  | 'workshop_cancelled'
  | 'waitlist_promoted'
  | 'results_published'
  | 'exchange_edit_rejected'
  | 'exchange_edit_approved'
  | 'organizer_broadcast'
  // Immediate, NOT a FollowNotificationKind: those three are all scheduled
  // reminders about a followed PERSON, built exclusively by
  // FollowNotificationSchedulerService.replaceJob with its hardcoded 3-way
  // jobId switch. This one fires now, push-first with email fallback and
  // preference gating — which is exactly what sendImmediate already does.
  | 'organizer_published_event'
  // Immediate for the same reason: a Swiss round auto-pairs the instant the
  // previous one completes, so the pairing IS the news — a reminder scheduled
  // against its start time would arrive after fighters had already been called.
  | 'swiss_round_published'
  // Immediate for the same reason: the draw of a pool round says each Fighter's Pool, piste and
  // time, or her place (S2 part 2, `pool-round-notice.ts`). Under the Swiss round's preference.
  | 'pool_round_drawn'
  // To the Event's organisers, at once: the bracket did not fill itself after the last Pool or
  // Swiss bout (ruling 1176, `phases/bracket-not-filled-notice.ts`). Passes the main switch (1177).
  | 'bracket_not_filled'
  // To them too: the Tournament is over, and level Fighters keep its final ranking closed until an
  // organiser says who comes first (`notifications/tournament-notice.ts`). Passes the main switch.
  | 'final_places_wait'
  // To them too: the table gave a bout to one side by hand, or undid it
  // (`phases/winner-decision-notice.ts`, ruling 2056). Passes the main switch.
  | 'winner_decision'
  // A name entered a bout, and its Fighter was to referee at that time: to the Event's organisers
  // (`referees/referee-change-notice.ts`). Passes the main switch, as the one above.
  | 'referee_replaced'
  // To the referee taken off, when he had been told of the duty.
  | 'referee_duty_removed'
  // FightBook (slice 1): to ONE fighter, at once — a new request, a yes, a cancelled spar. A
  // 'Not this time' sends nothing (ruling 663).
  | 'spar_request_received'
  | 'spar_agreed'
  | 'spar_cancelled'
  | 'spar_marked_done'
  // FightBook (slice 5): "someone is in" to the poster of an open call, once per call (the job id),
  // and "you were picked" to the fighter the poster chose. Nobody not picked is told.
  | 'spar_call_answered'
  | 'spar_call_picked'
  // FightBook (slice 4): a safety flag, to the club's admins or the super admins. Goes like any
  // notice, and passes the main switch: switched off, it still comes by email (ruling 698).
  | 'spar_flag_raised'
  // "Your recap is ready", the morning after an Event (`recap-ready.worker.ts`, ruling 1906).
  | 'recap_ready';

export type FollowNotificationKind =
  'follow_match_starting' | 'follow_referee_starting' | 'follow_workshop_starting';

export type NotificationKind =
  ScheduledNotificationKind | ImmediateNotificationKind | FollowNotificationKind;

/**
 * The notices the main switch does not stop: with it off they still come, by email. An organiser's
 * announcement ("the venue changed" is not a reminder), a safety flag to the club's admins
 * (ruling 698), a bracket that could not fill itself (ruling 1177), a final ranking that waits for the
 * organiser, a winner the table decided (ruling 2056) and a referee replaced, to the club's admins.
 * Only `isSwitchedOff` reads this: the email template stays the broadcast's own.
 */
const PASSES_MAIN_SWITCH: ReadonlySet<NotificationKind> = new Set<NotificationKind>([
  'organizer_broadcast',
  'spar_flag_raised',
  'bracket_not_filled',
  'final_places_wait',
  'winner_decision',
  'referee_replaced',
]);

/**
 * The per-kind opt-outs, as column names.
 *
 * Declared as a const array so the SELECT below and the type both come from
 * ONE list — the three hand-written `Pick<…, 'enabled' | 'schedule_changes' |
 * …>` unions that used to enumerate this were a fourth place to forget a new
 * toggle, and a toggle missing from the select reads as `undefined`, which is
 * not `=== false`, so the opt-out silently stops working.
 */
export const PREFERENCE_TOGGLE_COLUMNS = [
  'schedule_changes',
  'results_published',
  'organizer_updates',
  'swiss_round_published',
  'fightbook',
  'recap_ready',
] as const;

export type NotificationPreferenceToggle = (typeof PREFERENCE_TOGGLE_COLUMNS)[number];

export interface ScheduledNotificationJob {
  kind: NotificationKind;
  entityId: string;
  userId: string;
  recipientId?: string | null;
  forceEmail?: boolean;
  title: string;
  body: string;
  url: string;
  email?: string | null;
  emailSubject?: string | null;
  preference?: NotificationPreferenceToggle | null;
  severity?: 'info' | 'warning' | 'alert' | null;
  /** The start an alert was set for, where its builder says it: a duty alert rang for it (ruling 221). */
  startsAt?: string | null;
  /** A moved session's notice: where it ran before the first move (`workshop-move-notice.ts`). */
  movedFrom?: SessionPlace | null;
  /**
   * What the job's id names instead of `entityId`, for a notice about more than one row (a referee
   * duty): the queue sends one job per id, so another subject is another notice.
   */
  subject?: string;
  /**
   * What a notice about a thing that may change told: the one held under its id does not stop another
   * that tells something else (`sendImmediate`). Of a planned alert: what it said in place of its
   * own words (`alert-at-piste.ts`), written as it is sent.
   */
  told?: string;
  /** "You are next": the piste and the start it was sent for (`next-told.ts`), written as it is sent. */
  toldNext?: NextTold;
  /** Whom an alert is about, for the words chosen as it is sent (`piste-alerts.ts`). */
  about?: AlertAbout;
  /** When each bout of the duty was placed, as its alert was set: what it told (`duty-alert-rings.ts`). */
  boutStarts?: BoutStarts;
  /** A moved duty's message: where its bouts were, and where they are (`duty-move-notice.ts`). */
  dutyMove?: DutyMove;
  /** A moved duty's message queued again: what the one sent before it told (`duty-alert-rings.ts`). */
  messageTold?: MessageTold;
}

export interface ReminderInput extends ScheduledNotificationJob {
  startsAt: string | null;
  leadMinutes: number;
  now?: Date;
}

/** The columns the "your fight starts soon" alert is built from. */
export interface MatchStartRow {
  id: string;
  match_number_label: string | null;
  scheduled_at: string | null;
  red_registration_id: string | null;
  blue_registration_id: string | null;
}

/** A bout and the Registrations of its two sides. */
type BoutSides = Pick<MatchStartRow, 'id' | 'red_registration_id' | 'blue_registration_id'>;

type NotificationPreferenceRow = {
  user_id: string;
  enabled: boolean;
  match_starting_minutes_before: string | number | null;
  workshop_starting_minutes_before: string | number | null;
  referee_starting_minutes_before: string | number | null;
} & { [K in NotificationPreferenceToggle]?: boolean | null };

/** The `enabled` master switch plus every per-kind toggle. */
type TogglePreferences = Pick<NotificationPreferenceRow, 'enabled' | NotificationPreferenceToggle>;

/** The id a job is queued under: what it is about, and to whom. */
const jobIdOf = (
  job: Pick<ScheduledNotificationJob, 'kind' | 'entityId' | 'userId' | 'subject'>,
): string => buildNotificationJobId(job.kind, job.subject ?? job.entityId, job.userId);

/** A side of a bout whose name just came: the bout and the Registration. */
export const newSideKey = (matchId: string, registrationId: string): string =>
  `${matchId}|${registrationId}`;

/**
 * Only the names of some bouts changed, not their time or piste: `newSides` holds each side whose
 * name just came (`newSideKey`). The other side's alert may have rung already: set again, it would
 * ring a second time, because the new job takes the place of the one that rang (`scheduleReminder`).
 */
export interface NamesOnly {
  newSides: ReadonlySet<string>;
}

export function computeNotificationDelayMs(
  startsAt: string,
  leadMinutes: number,
  now = new Date(),
): number {
  const notifyAt = new Date(startsAt).getTime() - leadMinutes * 60_000;
  return Math.max(0, notifyAt - now.getTime());
}

function readLeadMinutes(
  row: Partial<NotificationPreferenceRow> | undefined,
  key: keyof Pick<
    NotificationPreferenceRow,
    | 'match_starting_minutes_before'
    | 'workshop_starting_minutes_before'
    | 'referee_starting_minutes_before'
  >,
  fallback: number,
): number {
  const raw = row?.[key];
  const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

@Injectable()
export class WebPushSender {
  private configured = false;

  constructor(private readonly config: ConfigService) {}

  async send(
    subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: { title: string; body: string; url: string; severity?: 'info' | 'warning' | 'alert' },
  ): Promise<void> {
    this.configure();
    await webPush.sendNotification(subscription, JSON.stringify(payload));
  }

  private configure(): void {
    if (this.configured) return;
    const publicKey = this.config.get<string>('VAPID_PUBLIC_KEY')?.trim();
    const privateKey = this.config.get<string>('VAPID_PRIVATE_KEY')?.trim();
    const subject = this.config.get<string>('VAPID_SUBJECT')?.trim() || 'mailto:admin@myclash.fr';

    if (!publicKey || !privateKey) {
      throw new Error('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be configured');
    }

    webPush.setVapidDetails(subject, publicKey, privateKey);
    this.configured = true;
  }
}

/** A `workshop_sessions` row as the own Workshop alert reads it. */
interface WorkshopSessionRow {
  id: string;
  starts_at: string | null;
  status: string | null;
  workshops?: { title?: string | null } | null;
}

/**
 * When a Workshop session rings: its start, or null when it has no time, is cancelled or has
 * begun. A delay cannot be negative, so the alert of a session already running would be sent at
 * once, as "starting soon".
 */
function sessionRingsAt(session: WorkshopSessionRow, now: Date): string | null {
  if (!session.starts_at || session.status === 'cancelled') return null;
  return new Date(session.starts_at).getTime() > now.getTime() ? session.starts_at : null;
}

/** A `referee_assignments` row as the referee's own reminder reads it. */
export interface RefereeAssignmentRow {
  id: string;
  person_id: string | null;
  pool_id: string | null;
  match_id: string | null;
  role: string | null;
  matches?: { match_number_label?: string | null } | null;
}

const OWN_DUTY_COLUMNS = `id, person_id, pool_id, match_id, role, matches ( match_number_label, ${DUTY_BOUT_COLUMNS}, ${ROUND_CODE_INPUTS} )`;

@Injectable()
export class NotificationSchedulerService {
  private readonly logger = new Logger(NotificationSchedulerService.name);

  constructor(
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue,
    private readonly supabase: SupabaseService,
  ) {}

  async scheduleReminder(input: ReminderInput): Promise<void> {
    const jobId = jobIdOf(input);
    const existing = await this.queue.getJob(jobId);
    await existing?.remove();

    if (!input.startsAt) return;

    await this.queue.add(NOTIFICATION_SEND_JOB, this.toJobData(input), {
      jobId,
      delay: computeNotificationDelayMs(input.startsAt, input.leadMinutes, input.now),
      // One that fired is kept: it is the memory of what rang (rulings 221, 1702).
      removeOnComplete: KEPT_ONCE_FIRED.has(input.kind) ? ALERT_KEPT : true,
      removeOnFail: 100,
    });
  }

  /**
   * Send now, once: a job already held under this id (a completed one is kept a day) wins, unless it
   * `told` something else: only the last one said counts. `replace` sends it again on purpose, removing
   * the held job first (ruling 186). One being sent at this instant cannot be removed: it throws.
   * `delayMs`: a little later than now, for a notice that is looked at again as it is sent.
   * `retryFailed`: a held job that failed gives its place, one that waits or was sent keeps it (ruling 1928).
   * The race, accepted: two overlapping sweeps both read "failed", and the second removes the job the first
   * has queued. The reader gets two only when that job is sent whole between the second's two Redis calls.
   */
  async sendImmediate(
    input: ScheduledNotificationJob,
    { replace = false, delayMs = 0, retryFailed = false } = {},
  ): Promise<void> {
    const jobId = jobIdOf(input);
    const existing = await this.queue.getJob(jobId);
    if (existing && !replace && existing.data?.told === input.told) {
      if (!retryFailed || !(await existing.isFailed())) return;
    }
    await existing?.remove();

    await this.queue.add(NOTIFICATION_SEND_JOB, input, {
      jobId,
      delay: delayMs,
      removeOnComplete: { age: 86_400 },
      removeOnFail: 100,
    });
  }

  /**
   * Enqueue many immediate notifications at once.
   *
   * sendImmediate costs TWO Redis round trips per recipient (getJob probe +
   * add). That is fine for the handful of people affected by a schedule change,
   * but a publish announcement fans out to every follower — at a thousand
   * followers the caller would sit on two thousand sequential round trips
   * inside the HTTP request and the publish button would visibly hang.
   *
   * addBulk collapses each chunk into one round trip, and the getJob probe is
   * dropped: BullMQ already ignores a duplicate explicit jobId, and callers of
   * this path own a stronger guard anyway (see events.first_published_at).
   *
   * `replace` sends again on purpose: the job held under each id (a completed one is kept a day)
   * is removed first, so it does not swallow the new one (a pool round drawn again).
   */
  async sendImmediateBulk(
    inputs: ScheduledNotificationJob[],
    { replace = false } = {},
  ): Promise<void> {
    const CHUNK = 500;
    for (let i = 0; i < inputs.length; i += CHUNK) {
      if (replace) {
        await Promise.all(
          inputs.slice(i, i + CHUNK).map(async (input) => {
            await (await this.queue.getJob(jobIdOf(input)))?.remove();
          }),
        );
      }
      const chunk = inputs.slice(i, i + CHUNK).map((input) => ({
        name: NOTIFICATION_SEND_JOB,
        data: input,
        opts: {
          jobId: jobIdOf(input),
          delay: 0,
          removeOnComplete: { age: 86_400 },
          removeOnFail: 100,
        },
      }));
      await this.queue.addBulk(chunk);
    }
  }

  async scheduleMatchStarting(matchId: string, now = new Date()): Promise<void> {
    await this.scheduleMatchStartingMany([matchId], now);
  }

  /**
   * Bring the "your fight starts soon" alert in line for MANY bouts at once.
   *
   * The single-bout call above delegates here, so there is ONE implementation
   * and the two cannot drift apart.
   *
   * WHY A BULK PATH EXISTS. Per bout this costs three database round trips
   * before it reaches the queue. The programme writes rewrite whole phases at a
   * time — regenerating a block can retime several hundred bouts — and several
   * hundred sequential round trips inside one HTTP request is not a slow
   * regeneration, it is a timeout. The reads below are set-based, so they cost
   * four queries whatever N is; only the queue work scales, and only with the
   * number of people who actually have an account.
   *
   * A null time still reaches `scheduleReminder`, which removes the existing
   * job before it checks. Unscheduling is a reschedule, and cancelling is what
   * this does for it.
   *
   * `names`: only these sides are new, and only their Fighters' alerts are set.
   */
  async scheduleMatchStartingMany(
    matchIds: readonly string[],
    now = new Date(),
    names?: NamesOnly,
  ): Promise<void> {
    const ids = Array.from(new Set(matchIds.filter(Boolean)));
    if (ids.length === 0) return;

    const { data: matchRows, error } = await this.supabase.service
      .from('matches')
      .select(
        `id, match_number_label, scheduled_at, red_registration_id, blue_registration_id, ${ROUND_CODE_INPUTS}`,
      )
      .in('id', ids);
    if (error) {
      // Its callers placed the Matches already: the placement stands, and the alerts are as they were.
      reportDatabaseFault('the read of matches', error, 'worker:notification-scheduler');
      return;
    }
    const rows = (matchRows ?? []) as MatchStartRow[];
    if (rows.length === 0) return;

    const userIdsByMatch = await this.claimedUsersByMatch(rows, names);
    const allUserIds = Array.from(new Set([...userIdsByMatch.values()].flat()));
    if (allUserIds.length === 0) return;
    const preferences = await this.getPreferencesByUser(allUserIds);

    await Promise.all(
      rows.flatMap((row) =>
        (userIdsByMatch.get(row.id) ?? []).map((userId) => {
          const preference = preferences.get(userId);
          if (preference?.enabled === false) return undefined;
          return this.scheduleReminder({
            kind: 'match_starting',
            entityId: row.id,
            userId,
            startsAt: row.scheduled_at,
            leadMinutes: readLeadMinutes(preference, 'match_starting_minutes_before', 10),
            ...matchStarting(roundCodeOrNull(row)),
            url: '/notifications',
            now,
          });
        }),
      ),
    );
  }

  /**
   * Which accounts to alert for each bout: registration → person →
   * `claimed_by_user_id`, two set-based reads for the whole batch.
   *
   * Kept per bout rather than flattened. Two bouts that share no fighter must
   * not alert each other's people, and a single map of every user in the batch
   * would do exactly that. "You are next" asks it too (`next-on-piste.service.ts`).
   */
  async claimedUsersByMatch(
    rows: ReadonlyArray<BoutSides>,
    names?: NamesOnly,
  ): Promise<Map<string, string[]>> {
    const sidesOf = (row: BoutSides): string[] =>
      [row.red_registration_id, row.blue_registration_id].filter(
        (id): id is string =>
          Boolean(id) && (!names || names.newSides.has(newSideKey(row.id, id as string))),
      );
    const registrationIds = Array.from(new Set(rows.flatMap(sidesOf)));
    if (registrationIds.length === 0) return new Map();

    const accounts = await this.accountsOf(registrationIds);
    const byMatch = new Map<string, string[]>();
    for (const row of rows) {
      const userIds = sidesOf(row)
        .map((registrationId) => accounts.get(registrationId))
        .filter((id): id is string => Boolean(id));
      if (userIds.length > 0) byMatch.set(row.id, Array.from(new Set(userIds)));
    }
    return byMatch;
  }

  /** The account that holds each of these Registrations' Persons. A read that fails is logged, and finds nobody. */
  private async accountsOf(registrationIds: string[]): Promise<Map<string, string>> {
    const db = this.supabase.service;
    const entries = (this.readOrWarn(
      'Entries of some bouts',
      await db.from('registrations').select('id, person_id').in('id', registrationIds),
    ) ?? []) as Array<{ id: string; person_id: string | null }>;
    const personIds = Array.from(
      new Set(entries.map((entry) => entry.person_id).filter((id): id is string => Boolean(id))),
    );
    if (personIds.length === 0) return new Map();
    const persons = (this.readOrWarn(
      'Fighters of some bouts',
      await db.from('persons').select('id, claimed_by_user_id').in('id', personIds),
    ) ?? []) as Array<{ id: string; claimed_by_user_id: string | null }>;
    const holder = new Map(persons.map((person) => [person.id, person.claimed_by_user_id]));
    return new Map(
      entries.flatMap(({ id, person_id }) => {
        const account = person_id && holder.get(person_id);
        return account ? [[id, account] as const] : [];
      }),
    );
  }

  /**
   * The own Workshop "starting soon" alert follows each booking as SAVED (operator ruling 210): set
   * for a confirmed seat of a session that can ring, removed for anything else (a seat that is not
   * confirmed, a session that is cancelled, has no time or has started, an account whose main
   * switch is off).
   *
   * It goes to the ACCOUNT that holds the booking's roster row. A booking names a roster row
   * (`workshop_enrollments.user_id` holds a `persons.id`), and the alert used to be addressed to
   * that id as if it were an account: it reached nobody. A guest has no account, and is told
   * nothing, as for the two sister notices (Workshop cancelled, waitlist place).
   *
   * Two doors. An organiser saved the session (`onlyPersonId` absent): every booking of it. One
   * booking changed (`onlyPersonId`): that one alone, whether its row is still there or not.
   * Its three reads here are best effort: one that fails is logged, and the alerts stay as they
   * were. The switches unreadable count as never saved. The queue is not caught: a booking door
   * logs it (`EnrollmentService`), and a session save still fails on it, as before.
   *
   * Named, not closed. A booking tapped again, or a session saved, inside the lead time sends the
   * alert a second time: a sent job is gone, and the new one is due at once. A booking that read
   * the session's time just before an organiser moved it can write last, and ring at the old
   * time. An alert whose removal failed does not ring once its seat is no longer confirmed, or its
   * session is cancelled: both are read again when it fires (`alert-still-wanted.ts`, ruling 213;
   * `alert-visibility.ts`).
   */
  async scheduleWorkshopSessionStarting(
    sessionId: string,
    onlyPersonId?: string,
    now = new Date(),
  ): Promise<void> {
    const oneBooking = onlyPersonId !== undefined;
    const what = `Workshop session ${sessionId}`;
    const db = this.supabase.service;
    const session = this.readOrWarn(
      what,
      await db
        .from('workshop_sessions')
        .select('id, starts_at, status, workshops ( title )')
        .eq('id', sessionId)
        .maybeSingle(),
    ) as WorkshopSessionRow | null;
    if (!session) return;

    const bookings = db
      .from('workshop_enrollments')
      .select('user_id, status')
      .eq('workshop_session_id', sessionId);
    const booked = this.readOrWarn(
      `Bookings of ${what}`,
      await (oneBooking ? bookings.eq('user_id', onlyPersonId) : bookings),
    ) as Array<{ user_id: string | null; status: string | null }> | null;
    // A read that failed says nothing: read as "no booking", it would remove a confirmed seat's alert.
    if (!booked) return;
    const statusByRow = new Map(booked.map((row) => [row.user_id, row.status]));
    // One booking: its roster row even when the booking is gone, so a cancelled seat loses its alert.
    const rowIds = oneBooking ? [onlyPersonId] : booked.map((row) => row.user_id);
    const ids = rowIds.filter((id): id is string => Boolean(id));
    if (ids.length === 0) return;

    const holders = this.readOrWarn(
      `Roster rows of the bookings of ${what}`,
      await db.from('persons').select('id, claimed_by_user_id').in('id', ids),
    ) as Array<{ id: string; claimed_by_user_id: string | null }> | null;
    if (holders) await this.setBookingAlerts(session, statusByRow, holders, now);
  }

  /**
   * The "session moved" notice of each account booked on a session, confirmed or waitlisted,
   * `WORKSHOP_MOVE_SETTLE_MS` after this move. A pending one is replaced, so the moves of a few
   * minutes send one notice; it keeps the place of the FIRST move (`movedFrom`), so a session
   * moved back sends none. `before` is where this move took it from. A guest booking has no
   * account to tell. A read that fails throws: the caller logs it, the move stands.
   *
   * The race: two moves at the same moment both find no pending job, and the later `movedFrom`
   * is the middle place. At worst one notice too many; the board sends its moves one by one.
   */
  async scheduleWorkshopMoved(sessionId: string, before: SessionPlace): Promise<void> {
    const moved = await readMovedSession(this.supabase.service, sessionId, before.startsAt);
    if (!moved || samePlace(moved.place, before)) return;
    const holders = await this.movedSessionHolders(sessionId);
    await Promise.all(
      holders.map(async (holder) => {
        const userId = holder.claimed_by_user_id;
        const jobId = buildNotificationJobId('workshop_moved', sessionId, userId);
        const pending = await this.queue.getJob(jobId);
        const movedFrom = (pending?.data as ScheduledNotificationJob | undefined)?.movedFrom;
        await pending?.remove();
        const job: ScheduledNotificationJob = {
          kind: 'workshop_moved',
          entityId: sessionId,
          userId,
          ...moved.text,
          url: '/notifications',
          email: holder.email,
          preference: 'schedule_changes',
          movedFrom: movedFrom ?? before,
        };
        await this.queue.add(NOTIFICATION_SEND_JOB, job, {
          jobId,
          delay: WORKSHOP_MOVE_SETTLE_MS,
          removeOnComplete: true,
          removeOnFail: 100,
        });
      }),
    );
  }

  /**
   * The accounts behind a session's confirmed and waitlisted bookings, with their roster address.
   * Two reads: a booking names a roster row (`workshop_enrollments.user_id`) with no foreign key to
   * embed through.
   */
  private async movedSessionHolders(
    sessionId: string,
  ): Promise<Array<{ claimed_by_user_id: string; email: string | null }>> {
    const db = this.supabase.service;
    const bookings = await db
      .from('workshop_enrollments')
      .select('user_id')
      .eq('workshop_session_id', sessionId)
      .in('status', ['confirmed', 'waitlisted']);
    if (bookings.error)
      throw new Error(`Bookings of moved session ${sessionId}: ${bookings.error.message}`);
    const rows = ((bookings.data ?? []) as Array<{ user_id: string | null }>)
      .map((row) => row.user_id)
      .filter((id): id is string => Boolean(id));
    if (rows.length === 0) return [];
    const people = await db.from('persons').select('claimed_by_user_id, email').in('id', rows);
    if (people.error)
      throw new Error(`Roster rows of moved session ${sessionId}: ${people.error.message}`);
    return (
      (people.data ?? []) as Array<{ claimed_by_user_id: string | null; email: string | null }>
    ).filter((p): p is { claimed_by_user_id: string; email: string | null } =>
      Boolean(p.claimed_by_user_id),
    );
  }

  /** Each account's alert for its booking of a session, at the lead its switches say. */
  private async setBookingAlerts(
    session: WorkshopSessionRow,
    statusByRow: Map<string | null, string | null>,
    holders: Array<{ id: string; claimed_by_user_id: string | null }>,
    now: Date,
  ): Promise<void> {
    const ringsAt = sessionRingsAt(session, now);
    const preferences = await this.getPreferencesByUser(
      holders.map((row) => row.claimed_by_user_id).filter((id): id is string => Boolean(id)),
    );
    await Promise.all(
      holders.map((row) => {
        const userId = row.claimed_by_user_id;
        // A guest booking: no account to tell.
        if (!userId) return undefined;
        const preference = preferences.get(userId);
        const wanted = statusByRow.get(row.id) === 'confirmed' && preference?.enabled !== false;
        return this.scheduleReminder({
          kind: 'workshop_starting',
          entityId: session.id,
          userId,
          // A null time removes the alert: a seat that is not confirmed has none, nor has an
          // account whose main switch is off.
          startsAt: wanted ? ringsAt : null,
          leadMinutes: readLeadMinutes(preference, 'workshop_starting_minutes_before', 15),
          ...workshopStarting(session.workshops?.title),
          url: '/notifications',
          now,
        });
      }),
    );
  }

  /** A read the alerts are set from. Best effort: one that fails is logged, and sets nothing. */
  private readOrWarn(
    what: string,
    { data, error }: { data: unknown; error: { code?: string } | null },
  ): unknown {
    if (error) {
      this.logger.warn(
        `${what} unreadable; its alerts stay as they were: ${databaseReason(error)}`,
      );
    }
    return data;
  }

  /**
   * The referee's own alert for the duty this row is of, whichever row: every other row of it is read
   * (`lockedRowsOfDuty`), then as for many (`scheduleRefereeDutiesStarting`).
   */
  async scheduleRefereeAssignmentStarting(assignmentId: string, now = new Date()): Promise<void> {
    const row = await this.getRefereeAssignment(assignmentId);
    if (!row) return;
    let rows: RefereeAssignmentRow[];
    try {
      rows = await lockedRowsOfDuty(this.supabase.service, row, OWN_DUTY_COLUMNS);
    } catch (err) {
      return this.logger.warn(
        `Referee assignment ${assignmentId}: the rest of its duty is unreadable; its reminder is left as it was: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    await this.scheduleRefereeDutiesStarting(rows, now);
  }

  /**
   * The referee's own "your duty starts soon" for MANY duties: the lock tells one, a retime of
   * the bouts every locked duty they start (`MatchAlertRefresherService`). It goes to the account
   * that holds his profile; a referee nobody holds is told nothing. The holders, their switches
   * and the bouts are read in sets, not per duty.
   *
   * ONE alert per duty, however many rows hold it: the caller hands every row of each
   * (`groupAlertDuties`). It rings before the next bout of the duty that waits.
   *
   * Each alert follows ruling 221 (`duty-alert-rings.ts`): set at that start, the record of one that
   * rang kept when there is nothing new to say, one that still waits removed when no bout is left to
   * ring for, or its account's main switch is off. The holders or the bouts
   * unreadable say nothing about the duties: their alerts stay as they were, with a warning. The
   * switches unreadable count as never saved, and nothing says so.
   */
  async scheduleRefereeDutiesStarting(
    duties: readonly RefereeAssignmentRow[],
    now = new Date(),
  ): Promise<void> {
    const told = await this.heldDuties(duties);
    if (told.length === 0) return;
    const accounts = [...new Set(told.map((one) => one.userId))];
    const preferences = await this.getPreferencesByUser(accounts);

    // Read only once a reminder can be set.
    const starts = await this.refereeDutyStarts(told.flatMap((one) => one.duty.rows));
    if (!starts) return;
    const roles = told.map((one) => one.duty.lead.role ?? '');
    const skills = await fetchRefereeSkillIndex(this.supabase.service, roles);
    await Promise.all(
      told.map(({ duty, userId }) => {
        const about = {
          role: skills.get(duty.lead.role ?? '')?.name,
          bout: duty.live.length > 1 ? null : roundCodeOrNull(duty.lead.matches),
        };
        return this.setOwnDutyAlert(duty, userId, {
          ring: ringOf(duty.live, starts),
          about,
          preference: preferences.get(userId),
          now,
        });
      }),
    );
  }

  /**
   * The message that a referee's bouts moved, for MANY duties (ruling 1073, `duty-move-notice.ts`): the
   * caller has just written the bouts, and calls this BEFORE `scheduleRefereeDutiesStarting`, whose alerts
   * say where they were. Read in sets, as there. Holders or bouts that cannot be read: nothing is queued,
   * with a warning. Every duty is served before a queue that refused one throws: the alerts are set next,
   * and a duty still waiting for its turn would read the new times as the old ones.
   */
  async scheduleRefereeDutiesMoved(
    duties: readonly RefereeAssignmentRow[],
    now = new Date(),
  ): Promise<void> {
    const told = await this.heldDuties(duties);
    if (told.length === 0) return;
    const starts = await this.refereeDutyStarts(told.flatMap((one) => one.duty.rows));
    if (!starts) return;
    // Each reader's lead: the message never comes after the reminder of the same start (review n1).
    const preferences = await this.getPreferencesByUser([
      ...new Set(told.map((one) => one.userId)),
    ]);
    const answers = await Promise.allSettled(
      told.map(({ duty, userId }) =>
        this.queueDutyMove(duty.lead, userId, ringOf(duty.live, starts), {
          now,
          leadMinutes: readLeadMinutes(
            preferences.get(userId),
            'referee_starting_minutes_before',
            10,
          ),
        }),
      ),
    );
    const refused = answers.find((answer) => answer.status === 'rejected');
    if (refused) throw refused.reason;
  }

  /**
   * At a lock (controller ruling K3), the message that this row's duty moved while the plan was unlocked: by the
   * rule of a retime, its "before" what the referee was told (the alert of the last lock, or the last message).
   * Whether the lock message goes too does not matter (controller ruling K3b): that one says the duty changed and
   * names no time, this one says when, and goes only when the start moved by 15 minutes or more. Read before the
   * lock sets the alerts again. What cannot be read sends nothing, with a warning, as at a retime; the other rows
   * of the duty unreadable throw, and the lock counts it as not told.
   */
  async scheduleRefereeAssignmentMoved(assignmentId: string, now = new Date()): Promise<void> {
    const row = await this.getRefereeAssignment(assignmentId);
    if (!row) return;
    const rows = await lockedRowsOfDuty(this.supabase.service, row, OWN_DUTY_COLUMNS);
    await this.scheduleRefereeDutiesMoved(rows, now);
  }

  /** One duty's message: set, or set again for ten more minutes, when its bouts are not where they were. */
  private async queueDutyMove(
    lead: RefereeAssignmentRow,
    userId: string,
    ring: DutyRing<RefereeAssignmentRow> | null,
    { now, leadMinutes }: { now: Date; leadMinutes: number },
  ): Promise<void> {
    if (!ring) return;
    const subject = dutyAlertKey(lead);
    const jobId = buildNotificationJobId('referee_duty_moved', subject, userId);
    const held = await this.queue.getJob(jobId);
    const alert = await this.queue.getJob(
      buildNotificationJobId('referee_starting', subject, userId),
    );
    const dutyMove = moveOf(ring.boutStarts, held, alert);
    if (!dutyMove) return;
    // What the one it replaces told stays with the job: the reminder reads it (`toldByMessage`).
    const messageTold = toldByMessage(held);
    await held?.remove();
    const job: ScheduledNotificationJob = {
      kind: 'referee_duty_moved',
      entityId: lead.id,
      subject,
      userId,
      // Worded as it is sent (`asSentNow`).
      title: '',
      body: '',
      url: '/notifications',
      preference: 'schedule_changes',
      dutyMove,
      ...(messageTold ? { messageTold } : {}),
    };
    await this.queue.add(NOTIFICATION_SEND_JOB, job, {
      jobId,
      delay: moveDelayMs(ring.next, now, leadMinutes),
      // Kept once it fired: it is the memory of what its reader was told.
      removeOnComplete: ALERT_KEPT,
      removeOnFail: 100,
    });
  }

  /** The duties whose referee's profile an account holds, with that account: nobody else can be told. */
  async heldDuties<Row extends RefereeAssignmentRow>(
    duties: readonly Row[],
  ): Promise<Array<{ duty: DutyGroup<Row>; userId: string }>> {
    const holders = await this.holdersOf(duties);
    return groupAlertDuties(duties).flatMap((duty) => {
      const userId = duty.lead.person_id ? holders.get(duty.lead.person_id) : undefined;
      return userId ? [{ duty, userId }] : [];
    });
  }

  /** One duty's own alert: set it, keep the record of one that rang, or remove one that waits. */
  private async setOwnDutyAlert(
    { lead }: DutyGroup<RefereeAssignmentRow>,
    userId: string,
    at: {
      ring: DutyRing<RefereeAssignmentRow> | null;
      about: { role?: string; bout: string | null };
      preference: Partial<NotificationPreferenceRow> | undefined;
      now: Date;
    },
  ): Promise<void> {
    const { ring, preference, now } = at;
    const subject = dutyAlertKey(lead);
    const held = await this.queue.getJob(
      buildNotificationJobId('referee_starting', subject, userId),
    );
    const leadMinutes = readLeadMinutes(preference, 'referee_starting_minutes_before', 10);
    const message = await this.queue.getJob(
      buildNotificationJobId('referee_duty_moved', subject, userId),
    );
    const step =
      ring && preference?.enabled !== false
        ? dutyAlertStep(ring, now, held, { leadMinutes, message })
        : 'remove';
    if (step === 'keep') return;
    // One that fired is kept: it is the memory of what rang.
    if (step === 'remove' || !ring) {
      if (held && !hasFired(held)) await held.remove();
      return;
    }
    await this.scheduleReminder({
      kind: 'referee_starting',
      entityId: ring.row.id,
      subject,
      userId,
      startsAt: ring.next,
      boutStarts: ring.boutStarts,
      leadMinutes,
      about: at.about,
      ...refereeStarting(at.about.role, at.about.bout),
      url: '/notifications',
      now,
    });
  }

  /**
   * The account that holds each referee's profile (post-0063 a duty names the profile, and an
   * alert needs an account). One read; a failed one is said, and tells nobody.
   */
  private async holdersOf(duties: readonly RefereeAssignmentRow[]): Promise<Map<string, string>> {
    const profileIds = [...new Set(duties.map((duty) => duty.person_id))].filter(
      (id): id is string => Boolean(id),
    );
    if (profileIds.length === 0) return new Map();
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id, claimed_by_user_id')
      .in('id', profileIds);
    if (error) {
      this.logger.warn(
        `Holders of ${profileIds.length} referee profile(s) unreadable; their reminders are left as they were: ${error.message}`,
      );
    }
    const rows = (data ?? []) as Array<{ id: string; claimed_by_user_id: string | null }>;
    return new Map(
      rows.flatMap((row) => (row.claimed_by_user_id ? [[row.id, row.claimed_by_user_id]] : [])),
    );
  }

  private async getRefereeAssignment(assignmentId: string): Promise<RefereeAssignmentRow | null> {
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select(OWN_DUTY_COLUMNS)
      .eq('id', assignmentId)
      .maybeSingle();
    if (error) {
      this.logger.warn(
        `Referee assignment ${assignmentId} unreadable; no reminder set: ${error.message}`,
      );
    }
    return (data as RefereeAssignmentRow | null) ?? null;
  }

  /**
   * Each duty's next bout that waits (`DutyStart`). The Matches unreadable is a different answer,
   * `null` for the whole set, logged once.
   */
  private async refereeDutyStarts(
    duties: readonly RefereeAssignmentRow[],
  ): Promise<Map<string, DutyStart> | null> {
    try {
      return await readDutyStarts(
        this.supabase.service,
        duties.map((duty) => ({ id: duty.id, matchId: duty.match_id, poolId: duty.pool_id })),
      );
    } catch (err) {
      this.logger.warn(
        `Referee assignment ${namedDuties(duties)}: its Matches are unreadable; its reminder is left as it was: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  private async getPreferencesByUser(
    userIds: string[],
  ): Promise<Map<string, Partial<NotificationPreferenceRow>>> {
    if (userIds.length === 0) return new Map();
    const { data, error } = await this.supabase.service
      .from('notification_preferences')
      .select(
        'user_id, enabled, match_starting_minutes_before, workshop_starting_minutes_before, referee_starting_minutes_before',
      )
      .in('user_id', userIds);
    // Unreadable ones count as never saved: the reminder is set, and the send asks again.
    if (error)
      reportDatabaseFault(
        'the read of notification_preferences',
        error,
        'worker:notification-scheduler',
      );

    return new Map(
      ((data ?? []) as NotificationPreferenceRow[]).map((preference) => [
        preference.user_id,
        preference,
      ]),
    );
  }

  private toJobData(input: ReminderInput): ScheduledNotificationJob {
    return {
      kind: input.kind,
      entityId: input.entityId,
      userId: input.userId,
      title: input.title,
      body: input.body,
      url: input.url,
      startsAt: input.startsAt,
      ...(input.preference ? { preference: input.preference } : {}),
      ...(input.boutStarts ? { boutStarts: input.boutStarts } : {}),
      ...(input.subject ? { subject: input.subject } : {}),
      ...(input.about ? { about: input.about } : {}),
    };
  }
}

@Processor(NOTIFICATION_QUEUE)
@Injectable()
export class NotificationSchedulerWorker extends SentryReportingWorkerHost {
  private readonly logger = new Logger(NotificationSchedulerWorker.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly config: ConfigService,
    private readonly sender: WebPushSender,
    private readonly mail: MailService,
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue,
  ) {
    super();
  }

  /**
   * What came of the job, which BullMQ keeps as its `returnvalue`: a duty's or a Fighter's alert that
   * fired is kept a day, and a dropped one rang for nobody (ruling 221, `duty-alert-rings.ts`).
   */
  async process(job: Job<ScheduledNotificationJob>): Promise<AlertOutcome> {
    const dropped = await this.reasonToDrop(job.data);
    if (dropped) return this.drop(job.data, dropped);
    const deps = { db: this.supabase.service, queue: this.queue };
    const atPiste = await alertAtPiste(deps, job.data, new Date());
    if (atPiste.step === 'drop') return this.drop(job.data, atPiste.why);
    if (atPiste.step === 'told') return this.toldByThePiste(job, atPiste.keep);
    const sent = await this.asSentNow(job, atPiste);
    if (!sent) return this.drop(job.data, 'not moved');
    const reached = await this.deliver(sent);
    if (reached && sent.kind === 'referee_duty_moved') await this.inPlaceOfTheReminder(sent);
    return ALERT_SENT;
  }

  private drop({ kind, entityId }: ScheduledNotificationJob, why: string): AlertOutcome {
    this.logger.log(`Dropped ${kind} for ${entityId}: ${why}`);
    return ALERT_DROPPED;
  }

  /** "You are next" told its reader already. `sent`: the reader was told, though not by this job. */
  private async toldByThePiste(
    job: Job<ScheduledNotificationJob>,
    keep: Partial<ScheduledNotificationJob>,
  ): Promise<AlertOutcome> {
    await job.updateData({ ...job.data, ...keep });
    this.logger.log(`Not sent ${job.data.kind} for ${job.data.entityId}: told by the piste`);
    return ALERT_SENT;
  }

  /**
   * One ring, not two: a moved duty's message that reached its referee takes the place of his own "starting soon"
   * for the same start when that one is due now too (`TOGETHER_MS`), as when Zoé's Pool is moved at 13:30 from
   * 14:00 to 13:40. One due later still rings: Paul, told at 11:10 that his duty continues at 15:00, is called at
   * 14:50. Its reminder then reads the message as what it told (`duty-alert-rings.ts`). The worker takes one job
   * at a time, and the message was queued first: a reminder taken by another worker cannot be removed, and both
   * ring, as before.
   */
  private async inPlaceOfTheReminder(sent: ScheduledNotificationJob): Promise<void> {
    const id = buildNotificationJobId(
      'referee_starting',
      sent.subject ?? sent.entityId,
      sent.userId,
    );
    const reminder = await this.queue.getJob(id);
    const startsAt = (reminder?.data as ScheduledNotificationJob | undefined)?.startsAt;
    if (!reminder || hasFired(reminder) || !startsAt || !sent.startsAt) return;
    if (Date.parse(startsAt) !== Date.parse(sent.startsAt)) return;
    if (reminder.timestamp + reminder.delay > Date.now() + TOGETHER_MS) return;
    try {
      await reminder.remove();
    } catch (err) {
      this.logger.warn(`The reminder of ${sent.entityId} rings too: ${logReason(err)}`);
    }
  }

  /**
   * The job as it is sent. A moved session's notice says where the session is NOW, or is not sent
   * when it is back where it was (`workshop-move-notice.ts`), and so does a moved duty's message
   * (`duty-move-notice.ts`). An alert that reads its piste (`alert-at-piste.ts`) says what it found
   * there, and keeps it on the job. Every other job goes as queued.
   */
  private async asSentNow(
    queued: Job<ScheduledNotificationJob>,
    atPiste: AtPiste,
  ): Promise<ScheduledNotificationJob | null> {
    const job = queued.data;
    if (atPiste.step === 'say') {
      await queued.updateData({ ...job, ...atPiste.keep });
      return { ...job, ...atPiste.text };
    }
    if (job.kind === 'referee_duty_moved') return this.movedDutyNow(queued);
    if (job.kind !== 'workshop_moved') return job;
    const text = await asItStands(this.supabase.service, job.entityId, job.movedFrom);
    return text ? { ...job, ...text } : null;
  }

  /**
   * A moved duty's message, to the account's own address when no phone rings. Where the bouts are
   * now stays with the job, sent or not: it is where the next move starts from.
   */
  private async movedDutyNow(
    queued: Job<ScheduledNotificationJob>,
  ): Promise<ScheduledNotificationJob | null> {
    const job = queued.data;
    const from = job.dutyMove?.from ?? {};
    const { text, starts, next } = await dutyAsItStands(
      this.supabase.service,
      job.entityId,
      from,
      new Date(),
    );
    // The start it tells, too: a reminder reads it as told once it is sent (`duty-alert-rings.ts`).
    if (starts) {
      await queued.updateData({ ...job, dutyMove: { from, to: starts }, startsAt: next });
    }
    if (!text) return null;
    const emails = await accountEmails(
      { supabase: this.supabase, logger: this.logger },
      [job.userId],
      'The message of a moved referee duty',
    );
    return { ...job, ...text, startsAt: next, email: emails.get(job.userId) ?? null };
  }

  /**
   * Why an alert whose minute came is not sent, or null. Asked when it FIRES: what was true when
   * it was queued may not be any more. Public first: a draft's alert reads nobody's follow.
   */
  private async reasonToDrop(job: ScheduledNotificationJob): Promise<string | null> {
    // Hidden (a draft, or one sent back to draft) or gone.
    if (!(await isPublicAlert(this.supabase, job))) return 'hidden or gone';
    // The follow, the booking or the roster row it was set for is no longer there (ruling 213),
    // or the duty is no longer locked (ruling 220).
    if (!(await isStillWanted(this.supabase, job))) return 'no longer wanted';
    return null;
  }

  /** Says whether a phone rang or a mail went out. */
  private async deliver(job: ScheduledNotificationJob): Promise<boolean> {
    const deliveryUserId = job.forceEmail ? null : job.userId;
    const preference = deliveryUserId ? await this.getPreference(deliveryUserId, job) : null;
    if (this.isSwitchedOff(job, preference)) {
      this.logger.log(`Skipped ${job.kind} for ${job.entityId}: switched off`);
      return false;
    }
    // An address with no account, or an announcement to a reader whose main switch is off.
    if (!deliveryUserId || preference?.enabled === false) {
      const mailed = await this.sendEmailFallback(job);
      await this.markReached(job, mailed);
      return mailed;
    }

    const rang = await ringPhones(
      { db: this.supabase.service, sender: this.sender, logger: this.logger },
      deliveryUserId,
      {
        title: job.title,
        body: job.body,
        url: job.url,
        severity: job.severity ?? undefined,
      },
    );
    // No phone alert set up, or every address was dead: the email is the fallback.
    const reached = rang > 0 || (await this.sendEmailFallback(job));
    await this.markReached(job, reached);
    this.logger.log(`Sent ${job.kind} notification for ${job.entityId} to ${rang} subscriptions`);
    return reached;
  }

  /** The reader's switches. Unreadable ones count as never saved: the notice goes, with a warning. */
  private async getPreference(
    userId: string,
    { kind, entityId }: ScheduledNotificationJob,
  ): Promise<TogglePreferences | null> {
    const { data, error } = await this.supabase.service
      .from('notification_preferences')
      .select(`user_id, enabled, ${PREFERENCE_TOGGLE_COLUMNS.join(', ')}`)
      .eq('user_id', userId)
      .maybeSingle();
    // The notice, not the reader: an account id is personal data, and the line needs none to act on.
    if (error) {
      this.logger.warn(
        `The reader's switches for ${kind} of ${entityId} are unreadable, taken as on: ${databaseReason(error)}`,
      );
    }
    return (data as TogglePreferences | null) ?? null;
  }

  /**
   * Off means off (operator ruling 200): no push and no email. A notice is off
   * when its own switch is, or when the main switch is. A broadcast (an
   * organiser's, or an instructor's to a Workshop) passes the main switch and
   * goes by email: "the venue changed" is not a reminder. The email is the
   * fallback of a reader with no push subscription, never the answer to a switch.
   */
  private isSwitchedOff(
    job: ScheduledNotificationJob,
    preference: TogglePreferences | null,
  ): boolean {
    if (job.preference && preference?.[job.preference] === false) return true;
    return preference?.enabled === false && !PASSES_MAIN_SWITCH.has(job.kind);
  }

  /** Emails the notice when the job carries an address. Says whether a mail went out. */
  private async sendEmailFallback(job: ScheduledNotificationJob): Promise<boolean> {
    if (!job.email) return false;
    const actionUrl = this.emailLink(job.url);
    if (job.kind === 'organizer_broadcast') {
      await this.mail.sendBroadcastNotification({
        to: job.email,
        subject: job.emailSubject ?? job.title,
        title: job.title,
        body: job.body,
        actionUrl,
        severity: job.severity ?? 'info',
      });
      return true;
    }
    await this.mail.sendNotification({
      to: job.email,
      subject: job.emailSubject ?? job.title,
      title: job.title,
      body: job.body,
      actionUrl,
    });
    return true;
  }

  /**
   * A notice's `url` is a path on the public app, which the phone's service worker opens on its
   * own site. An email has no site, so its button needs the whole address: `app.${DOMAIN}`, the
   * shape of every other mailed link (`pass-email.service.ts`). A whole address stays as it is.
   */
  private emailLink(url: string): string {
    const domain = this.config.get<string>('DOMAIN', 'myclash.localhost');
    return new URL(url, `https://app.${domain}`).toString();
  }

  /**
   * A broadcast recipient is delivered only when a phone rang or a mail went out (ruling 891). With
   * no phone and no address nothing reached them, and "delivered" told the organiser otherwise.
   */
  private async markReached(job: ScheduledNotificationJob, reached: boolean): Promise<void> {
    if (reached) return this.markRecipient(job, 'delivered');
    return this.markRecipient(job, 'failed', 'no_phone_and_no_email');
  }

  private async markRecipient(
    job: ScheduledNotificationJob,
    status: 'delivered' | 'failed',
    error?: string,
  ): Promise<void> {
    if (!job.recipientId) return;
    const { error: writeError } = await this.supabase.service
      .from('event_broadcast_recipients')
      .update({
        delivery_status: status,
        delivered_at: status === 'delivered' ? new Date().toISOString() : null,
        error: error ?? null,
      })
      .eq('id', job.recipientId);
    // The phone rang by now: a job that fails here is run again, and rings it twice.
    if (writeError)
      reportDatabaseFault(
        'the write of event_broadcast_recipients',
        writeError,
        'job/broadcast-recipient',
      );
  }
}
