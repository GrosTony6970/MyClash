/**
 * The people concerned are told that a referee was replaced (decisions 37 and 43, ADR-016).
 *
 * The swap stored what it did (`referee_duty_changes`, migration 0312); this reads the changes not
 * told yet and sends:
 *   - to the club's admins and owners, always: one message for all the changes of one telling;
 *   - to the new referee, when the plan is locked: what the lock sends for a duty
 *     (`auto-assign.controller.ts`). On an open plan nobody has been told a duty yet;
 *   - to the referee taken off, when the plan is locked, by the bar of the lock's own message
 *     (`tournamentRings`): that one is held back for a draft, so he never heard of that duty.
 *
 * Then it marks them told. So a worker that stops between the swap and the messages sends them at
 * its next scan. A message that fails is logged, and its change counts as told: the queue is the one
 * that retries a delivery. The organisers' message is named by the NEWEST change: the queue drops a
 * second message with the same subject for a day, and a telling cut short may be told again with one
 * change more.
 *
 * Neither function throws, and no line of the log holds an id of a person.
 */
import type { Logger } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import { logReason, OwnWordsError } from '../../common/log-reason';
import { inListChunks } from '../../common/postgrest-in-list';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { tournamentRings } from '../../workers/alert-visibility';
import type { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import type { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { accountEmails } from '../notifications/account-emails';
import { tellClubAdmins } from '../notifications/event-admins';
import type { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import {
  refereeCheckFailed,
  refereeDutyRemoved,
  refereesChanged,
  type RefereeChange,
} from '../notifications/notice-texts/referee-change-texts';
import type { SupabaseService } from '../supabase/supabase.service';
import type { ClashCause } from './clashing-duties';
import { DUTY_BOUT_COLUMNS, dutyMessage, groupDuties, type DutyOfUnit } from './duty-units';

export interface RefereeNoticeDeps {
  supabase: SupabaseService;
  notifications: Pick<
    NotificationSchedulerService,
    'sendImmediate' | 'scheduleRefereeAssignmentStarting' | 'scheduleRefereeAssignmentMoved'
  >;
  followNotifications: Pick<FollowNotificationSchedulerService, 'scheduleRefereeStarting'>;
  notificationEvents: Pick<NotificationEventsService, 'assignmentChanged'>;
  logger: Pick<Logger, 'warn' | 'error'>;
  /** The site's domain, from the same `DOMAIN` setting as every mailed link. */
  domain: string;
}

interface ChangeRow {
  id: string;
  tournament_id: string | null;
  leaving_person_id: string;
  taking_person_id: string | null;
  outcome: RefereeChange['outcome'];
  cause: ClashCause;
  unit_name: string;
  new_row_ids: string[];
  was_locked: boolean;
}

interface Profile {
  name: string;
  account: string | null;
}

const ADMIN_NOTICE = 'The referee change notice';

async function untoldChanges(d: RefereeNoticeDeps, eventId: string): Promise<ChangeRow[]> {
  const { data, error } = await d.supabase.service
    .from('referee_duty_changes')
    .select(
      'id, tournament_id, leaving_person_id, taking_person_id, outcome, cause, unit_name, new_row_ids, was_locked',
    )
    .eq('event_id', eventId)
    .is('told_at', null)
    .order('created_at');
  if (error) throw databaseFailed('the read of referee_duty_changes', error);
  return (data ?? []) as ChangeRow[];
}

/** The Event's club, and where its referee assignments open. */
async function boardOf(d: RefereeNoticeDeps, eventId: string) {
  const { data, error } = await d.supabase.service
    .from('events')
    .select('id, organization_id, organizations!inner(slug)')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  const event = data as unknown as {
    organization_id: string;
    organizations: { slug: string } | null;
  } | null;
  if (!event?.organizations) throw new OwnWordsError('the Event came without its club');
  return {
    clubId: event.organization_id,
    url: `https://admin.${d.domain}/org/${event.organizations.slug}/events/${eventId}/referees#assignments`,
  };
}

async function profilesOf(
  d: RefereeNoticeDeps,
  personIds: readonly string[],
): Promise<Map<string, Profile>> {
  const profiles = new Map<string, Profile>();
  for (const ids of inListChunks([...new Set(personIds)])) {
    const { data, error } = await d.supabase.service
      .from('global_persons')
      .select('id, given_name, family_name, claimed_by_user_id')
      .in('id', ids);
    if (error) throw databaseFailed('the read of global_persons', error);
    for (const row of (data ?? []) as Array<{
      id: string;
      given_name: string | null;
      family_name: string | null;
      claimed_by_user_id: string | null;
    }>) {
      const name = `${row.given_name ?? ''} ${row.family_name ?? ''}`.trim();
      profiles.set(row.id, { name, account: row.claimed_by_user_id });
    }
  }
  return profiles;
}

/** The Tournaments of `changes` whose duties their referees had been told of. */
async function ringingTournaments(
  d: RefereeNoticeDeps,
  changes: readonly ChangeRow[],
): Promise<Set<string>> {
  const ids = [...new Set(changes.flatMap((c) => (c.tournament_id ? [c.tournament_id] : [])))];
  const shown = new Set<string>();
  for (const piece of inListChunks(ids)) {
    const { data, error } = await d.supabase.service
      .from('tournaments')
      .select('id, status, events(status)')
      .in('id', piece);
    if (error) throw databaseFailed('the read of tournaments', error);
    for (const row of (data ?? []) as Array<{ id: string; status: string; events: unknown }>) {
      if (tournamentRings(row)) shown.add(row.id);
    }
  }
  return shown;
}

/** One send each: a failed one is a line of the log, and the next goes on. */
async function trySend(d: RefereeNoticeDeps, what: string, send: () => Promise<void>) {
  try {
    await send();
  } catch (cause) {
    d.logger.error(`${what} was not sent: ${logReason(cause)}`);
  }
}

async function tellTakenOff(
  d: RefereeNoticeDeps,
  changes: readonly ChangeRow[],
  profiles: ReadonlyMap<string, Profile>,
): Promise<void> {
  const shown = await ringingTournaments(d, changes);
  const told = changes.flatMap((change) => {
    if (change.tournament_id === null || !shown.has(change.tournament_id)) return [];
    const userId = profiles.get(change.leaving_person_id)?.account;
    if (userId) return [{ change, userId }];
    d.logger.warn('A referee taken off a locked duty has no account: not told');
    return [];
  });
  const emails = await accountEmails(
    d,
    [...new Set(told.map((one) => one.userId))],
    'The notice of a removed referee duty',
  );
  for (const { change, userId } of told) {
    await trySend(d, 'The notice of a removed referee duty', () =>
      d.notifications.sendImmediate({
        kind: 'referee_duty_removed',
        entityId: change.id,
        userId,
        ...refereeDutyRemoved(change.unit_name),
        url: '/notifications',
        email: emails.get(userId) ?? null,
        preference: 'schedule_changes',
      }),
    );
  }
}

const DUTY_COLUMNS = `id, person_id, role, pool_id, match_id, matches ( ${DUTY_BOUT_COLUMNS} )`;

/**
 * The two "your duty starts soon" of the duty this row is of: the referee's and his followers'. The message
 * that its bouts moved is asked first, as the seam and the lock ask it: it reads what the referee was told from
 * the alert that the next step sets again (review n3).
 */
async function remind(d: RefereeNoticeDeps, what: string, rowId: string): Promise<void> {
  await trySend(d, what, () => d.notifications.scheduleRefereeAssignmentMoved(rowId));
  await trySend(d, what, () => d.notifications.scheduleRefereeAssignmentStarting(rowId));
  await trySend(d, what, () => d.followNotifications.scheduleRefereeStarting(rowId));
}

/**
 * What the lock does for each duty it locks: once per duty, though the swap wrote a row per bout and
 * two swaps may have given one person two bouts of one Pool (`duty-units.ts`).
 */
async function tellNewReferees(d: RefereeNoticeDeps, changes: readonly ChangeRow[]): Promise<void> {
  const rows = await readEveryRowOfListOrFault<DutyOfUnit & Record<string, unknown>>(
    'the read of referee_assignments',
    changes.flatMap((change) => change.new_row_ids),
    (ids) => d.supabase.service.from('referee_assignments').select(DUTY_COLUMNS).in('id', ids),
  );
  for (const duty of groupDuties(rows)) {
    const { lead, live } = duty;
    if (live.length === 0) continue;
    const what = 'A message to a new referee';
    await remind(d, what, lead.id);
    await trySend(d, what, () =>
      d.notificationEvents.assignmentChanged(lead.id, { about: dutyMessage(duty) }),
    );
  }
}

/**
 * Whoever was taken off one bout may keep the others of the same Pool. His alert may be about the bout
 * that went: it is set again for those he keeps, and one that rang already for them does not ring again
 * (`duty-alert-rings.ts`).
 */
async function remindWhoStays(
  d: RefereeNoticeDeps,
  eventId: string,
  changes: readonly ChangeRow[],
): Promise<void> {
  const rows = await readEveryRowOfListOrFault<DutyOfUnit & Record<string, unknown>>(
    'the read of referee_assignments',
    [...new Set(changes.map((change) => change.leaving_person_id))],
    (people) =>
      d.supabase.service
        .from('referee_assignments')
        .select(DUTY_COLUMNS)
        .eq('event_id', eventId)
        .eq('status', 'confirmed')
        .in('person_id', people)
        .not('match_id', 'is', null),
  );
  for (const { lead } of groupDuties(rows)) {
    await remind(d, 'An alert of a referee who keeps other bouts', lead.id);
  }
}

async function markTold(d: RefereeNoticeDeps, changes: readonly ChangeRow[]): Promise<void> {
  const told_at = new Date().toISOString();
  for (const ids of inListChunks(changes.map((change) => change.id))) {
    const { error } = await d.supabase.service
      .from('referee_duty_changes')
      .update({ told_at })
      .in('id', ids);
    if (error) throw databaseFailed('the write of referee_duty_changes', error);
  }
}

export async function tellRefereeChanges(d: RefereeNoticeDeps, eventId: string): Promise<void> {
  try {
    const changes = await untoldChanges(d, eventId);
    if (changes.length === 0) return;
    const { clubId, url } = await boardOf(d, eventId);
    const profiles = await profilesOf(
      d,
      changes.flatMap((c) => [c.leaving_person_id, c.taking_person_id].filter((id) => id !== null)),
    );
    const nameOf = (personId: string | null) =>
      personId === null ? null : (profiles.get(personId)?.name ?? '');
    await tellClubAdmins(d, clubId, ADMIN_NOTICE, {
      kind: 'referee_replaced',
      entityId: changes.at(-1)!.id,
      ...refereesChanged(
        changes.map((change) => ({
          leaving: nameOf(change.leaving_person_id),
          taking: nameOf(change.taking_person_id),
          unit: change.unit_name,
          fightsInIt: change.cause === 'fights-in-it',
          outcome: change.outcome,
        })),
      ),
      url,
    });
    const locked = changes.filter((change) => change.was_locked);
    await tellTakenOff(d, locked, profiles);
    await tellNewReferees(d, locked);
    await remindWhoStays(d, eventId, locked);
    await markTold(d, changes);
  } catch (cause) {
    d.logger.error(`The referee changes of an Event were not told: ${logReason(cause)}`);
  }
}

/** The check of new names failed five times, and its notes are gone: the organisers must look. */
export async function tellArrivalCheckFailed(
  d: RefereeNoticeDeps,
  eventId: string,
  firstNoteId: string,
): Promise<void> {
  try {
    const { clubId, url } = await boardOf(d, eventId);
    await tellClubAdmins(d, clubId, 'The notice of a failed referee check', {
      kind: 'referee_replaced',
      entityId: firstNoteId,
      ...refereeCheckFailed(),
      url,
    });
  } catch (cause) {
    d.logger.error(`The notice of a failed referee check was not sent: ${logReason(cause)}`);
  }
}
