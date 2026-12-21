/**
 * A referee whose name enters a bout at that time is replaced (ADR-016, 2026-12-13).
 *
 * Paul referees semi-final 1 and wins his quarter-final. Whatever wrote his name into the semi-final,
 * the database noted it (`bout_name_arrivals`, migration 0311). The worker reads the notes every 5 s,
 * Event by Event: it keeps those that are still true (`arrivals-of-notes.ts`), asks the referee board
 * for the first duty they take away and who is free (`nextClash`, the one checker), and swaps it with
 * one database function that also stores what it did (`replace_referee_duty`, 0312). Then it asks again.
 * Then it sets the "your bout starts soon" of the bouts the names entered: a bout placed before its
 * Fighters were known had none. At its end a scan tells every change not told yet (`referee-change-notice.ts`), one a stopped worker
 * left included.
 *
 * Nothing here is in the way of a pad (hard rule 3): the pad's save writes the note and goes on.
 *
 * The races, named:
 *   - two bouts that end together: one worker, one duty at a time, the Event read again before each;
 *   - a duty or a person that moved between the judgement and the swap: the function answers `gone` or
 *     `stale`, and the duty is judged again, three times at most;
 *   - a note written while a scan runs stays: a scan forgets the notes it read, by id;
 *   - a door of the app that writes a duty between the function's check and its commit (ADR-016).
 */
import { BeforeApplicationShutdown, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { databaseFailed } from '../../common/database-failed';
import { logReason, OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { inListChunks } from '../../common/postgrest-in-list';
import { TimedScan } from '../../common/timed-scan';
import { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { MatchAlertRefresherService } from '../notifications/match-alert-refresher.service';
import { SupabaseService } from '../supabase/supabase.service';
import { arrivalsOfNotes, NAME_NOTE_SELECT, type NameNote } from './arrivals-of-notes';
import { AssignmentBoardService } from './assignment-board.service';
import type { Arrival } from './clashing-duties';
import type { ClashPlan } from './next-clash';
import {
  tellArrivalCheckFailed,
  tellRefereeChanges,
  type RefereeNoticeDeps,
} from './referee-change-notice';

const NOTES_PER_SCAN = 500;
/**
 * The most duties one check acts on. Far above any draw: it bounds a fault that would make two
 * referees replace each other for ever. The notes stay, and the next try goes on from there.
 */
const DUTIES_PER_CHECK = 200;
/** How often one duty is judged again when it, or the new referee, moved meanwhile. */
const TRIES_PER_DUTY = 3;
/** How long the notes wait after each failed check; after one more they are given up. */
const RETRY_AFTER_MS = [5_000, 30_000, 120_000, 600_000];
const LAST_TRY = RETRY_AFTER_MS.length + 1;
/** A told change goes after a day: until then it keeps a started duty from being told again. */
const TOLD_KEPT_MS = 24 * 3_600_000;
const PURGE_EVERY_MS = 3_600_000;

/** 'stopping': the worker stops, between two duties. The notes stay and are read again. */
type CheckEnd = 'checked' | 'stopping';

@Injectable()
export class NameArrivalsService implements OnModuleDestroy, BeforeApplicationShutdown {
  private readonly logger = new Logger(NameArrivalsService.name);
  /** Every 5 s, one at a time. A stop ends the scan in flight before its next duty. */
  private readonly scan = new TimedScan(
    { name: 'Name-arrivals', everyMs: 5_000, logger: this.logger },
    () => this.runOnce(),
  );
  private purgeAt = 0;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly board: AssignmentBoardService,
    private readonly notifications: NotificationSchedulerService,
    private readonly followNotifications: FollowNotificationSchedulerService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly matchAlerts: MatchAlertRefresherService,
    private readonly config: ConfigService,
  ) {}

  /** The worker process alone calls it (workers/worker-role.ts, ruling 809). */
  start(): void {
    this.scan.start();
  }

  onModuleDestroy(): void {
    this.scan.stop();
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.scan.settled();
  }

  /** One scan: the notes, then the messages, sent also when the notes could not be read. */
  async runOnce(): Promise<void> {
    try {
      await this.checkNotes();
    } finally {
      if (!this.scan.stopping()) await this.tellChanges();
    }
  }

  /** A failed Event is tried again later and does not stop the next one. */
  private async checkNotes(): Promise<void> {
    for (const [eventId, notes] of await this.readNotes()) {
      if (this.scan.stopping()) return;
      try {
        if ((await this.checkEvent(eventId, notes)) === 'stopping') return;
        await this.remind(notes);
        await this.forget(notes);
      } catch (err) {
        await this.tryLater(notes, err);
      }
    }
  }

  private get noticeDeps(): RefereeNoticeDeps {
    return {
      supabase: this.supabase,
      notifications: this.notifications,
      followNotifications: this.followNotifications,
      notificationEvents: this.notificationEvents,
      logger: this.logger,
      domain: this.config.get<string>('DOMAIN') ?? 'myclash.localhost',
    };
  }

  /** Every change not told yet, this scan's or one a stopped worker left. Never throws. */
  private async tellChanges(): Promise<void> {
    try {
      await this.purgeTold();
      const { data, error } = await this.supabase.service
        .from('referee_duty_changes')
        .select('event_id')
        .is('told_at', null)
        .limit(NOTES_PER_SCAN);
      if (error) throw databaseFailed('the read of referee_duty_changes', error);
      const eventIds = ((data ?? []) as Array<{ event_id: string }>).map((row) => row.event_id);
      for (const eventId of new Set(eventIds)) await tellRefereeChanges(this.noticeDeps, eventId);
    } catch (err) {
      this.logger.warn(`The referee changes were not told: ${logReason(err)}`);
    }
  }

  private async purgeTold(): Promise<void> {
    if (Date.now() < this.purgeAt) return;
    this.purgeAt = Date.now() + PURGE_EVERY_MS;
    const { error } = await this.supabase.service
      .from('referee_duty_changes')
      .delete()
      .lt('told_at', new Date(Date.now() - TOLD_KEPT_MS).toISOString());
    if (error) throw databaseFailed('the delete of referee_duty_changes', error);
  }

  /** The notes whose time has come, oldest first, by Event. */
  private async readNotes(): Promise<Map<string, NameNote[]>> {
    const { data, error } = await this.supabase.service
      .from('bout_name_arrivals')
      .select(NAME_NOTE_SELECT)
      .lte('next_try_at', new Date().toISOString())
      .order('next_try_at')
      .limit(NOTES_PER_SCAN);
    if (error) throw databaseFailed('the read of bout_name_arrivals', error);
    const byEvent = new Map<string, NameNote[]>();
    for (const note of (data ?? []) as NameNote[]) {
      byEvent.set(note.event_id, [...(byEvent.get(note.event_id) ?? []), note]);
    }
    return byEvent;
  }

  private async checkEvent(eventId: string, notes: readonly NameNote[]): Promise<CheckEnd> {
    const arrivals = await arrivalsOfNotes(this.supabase.service, notes);
    if (!(await this.anyReferees(eventId, arrivals))) return 'checked';

    const handled = new Set<string>();
    const refusals = new Map<string, number>();
    let givenUp = false;
    for (let acted = 0; ; acted += 1) {
      if (this.scan.stopping()) return 'stopping';
      if (acted === DUTIES_PER_CHECK) {
        throw new OwnWordsError(`${DUTIES_PER_CHECK} referee duties changed in one check`);
      }
      const clash = await this.board.nextClash(eventId, arrivals, handled);
      if (!clash) break;
      if (clash.taking === 'started') {
        await this.storeStarted(eventId, clash);
        for (const id of clash.rowIds) handled.add(id);
        continue;
      }
      if ((await this.swap(eventId, clash, clash.taking)) === 'done') continue;
      const duty = clash.rowIds[0]!;
      refusals.set(duty, (refusals.get(duty) ?? 0) + 1);
      if (refusals.get(duty) === TRIES_PER_DUTY) {
        for (const id of clash.rowIds) handled.add(id);
        givenUp = true;
      }
    }
    if (givenUp) {
      throw new OwnWordsError(`a referee duty changed at each of ${TRIES_PER_DUTY} tries`);
    }
    return 'checked';
  }

  /** Most Fighters referee nothing: the whole board is read only when one of them does. */
  private async anyReferees(eventId: string, arrivals: readonly Arrival[]): Promise<boolean> {
    for (const people of inListChunks(arrivals.map((arrival) => arrival.personId))) {
      const { data, error } = await this.supabase.service
        .from('referee_assignments')
        .select('id')
        .eq('event_id', eventId)
        .in('person_id', people)
        .limit(1);
      if (error) throw databaseFailed('the read of referee_assignments', error);
      if ((data ?? []).length > 0) return true;
    }
    return false;
  }

  /**
   * `done`, or why nothing was written: `gone`, `stale` (migrations 0312, 0341). `no_place`: nobody takes
   * the duty, and it is stored with that cause (ruling 1075).
   */
  private async swap(
    eventId: string,
    clash: ClashPlan,
    taking: { personId: string; dutyRowIds: string[] } | 'no_place' | null,
  ): Promise<unknown> {
    const person = taking === 'no_place' ? null : taking;
    const { data, error } = await this.supabase.service.rpc('replace_referee_duty', {
      p_event_id: eventId,
      p_row_ids: clash.rowIds,
      p_person_id: person?.personId ?? null,
      p_seen_row_ids: person?.dutyRowIds ?? [],
      p_cause: clash.cause,
      p_unit_name: clash.unitName,
      p_no_place: taking === 'no_place',
    });
    if (error) throw databaseFailed('the call of replace_referee_duty', error);
    return data;
  }

  /** A duty under way stays as it is; the organisers are told, once however often it is found. */
  private async storeStarted(eventId: string, clash: ClashPlan): Promise<void> {
    const { error } = await this.supabase.service.from('referee_duty_changes').upsert(
      {
        event_id: eventId,
        leaving_person_id: clash.leaving.personId,
        taking_person_id: null,
        outcome: 'started',
        cause: clash.cause,
        unit_name: clash.unitName,
        first_row_id: clash.rowIds[0]!,
        was_locked: false,
      },
      { onConflict: 'first_row_id,outcome', ignoreDuplicates: true },
    );
    if (error) throw databaseFailed('the write of referee_duty_changes', error);
  }

  /**
   * The reminders of the bouts these names entered, for those that still wait to be fought. Only once
   * their check is over: a reminder already due rings at once, so each retry would ring it again.
   * Never throws: a missed reminder must not keep the notes.
   */
  private async remind(notes: readonly NameNote[]): Promise<void> {
    // A team's side reminds nobody: the alert is a Registration's.
    const names = notes.flatMap(({ match_id, registration_id }) =>
      match_id && registration_id ? [{ matchId: match_id, registrationId: registration_id }] : [],
    );
    try {
      const waiting = new Set<string>();
      for (const ids of inListChunks([...new Set(names.map((name) => name.matchId))])) {
        const { data, error } = await this.supabase.service
          .from('matches')
          .select('id')
          .eq('status', 'scheduled')
          .in('id', ids);
        if (error) throw databaseFailed('the read of matches', error);
        for (const row of (data ?? []) as Array<{ id: string }>) waiting.add(row.id);
      }
      const inWaiting = names.filter((name) => waiting.has(name.matchId));
      if (inWaiting.length > 0) await this.matchAlerts.refreshNames(inWaiting);
    } catch (err) {
      this.logger.warn(`The reminders of new names were not set: ${logReason(err)}`);
    }
  }

  private async forget(notes: readonly NameNote[]): Promise<void> {
    for (const ids of inListChunks(notes.map((note) => note.id))) {
      const { error } = await this.supabase.service
        .from('bout_name_arrivals')
        .delete()
        .in('id', ids);
      if (error) throw databaseFailed('the delete of bout_name_arrivals', error);
    }
  }

  /**
   * A failed check: its notes wait, longer each time. After the fifth it is reported, the organisers
   * are told to look, and they go: the clash then shows in red on the referee screens, as after any
   * other change. A failure in here is logged and leaves the notes as they were, so the next scan
   * tries again.
   */
  private async tryLater(notes: readonly NameNote[], cause: unknown): Promise<void> {
    const byAttempts = new Map<number, NameNote[]>();
    for (const note of notes) {
      byAttempts.set(note.attempts, [...(byAttempts.get(note.attempts) ?? []), note]);
    }
    try {
      for (const [attempts, group] of byAttempts) {
        const tries = attempts + 1;
        this.logger.warn(
          `The check of the names that entered a bout failed, try ${tries} of ${LAST_TRY}: ${logReason(cause)}`,
        );
        const waitMs = RETRY_AFTER_MS[attempts];
        if (waitMs === undefined) await this.giveUp(group, cause);
        else await this.wait(group, tries, waitMs);
      }
    } catch (err) {
      this.logger.warn(`The notes of a failed check were not moved: ${logReason(err)}`);
    }
  }

  private async wait(notes: readonly NameNote[], tries: number, waitMs: number): Promise<void> {
    const next_try_at = new Date(Date.now() + waitMs).toISOString();
    for (const ids of inListChunks(notes.map((note) => note.id))) {
      const { error } = await this.supabase.service
        .from('bout_name_arrivals')
        .update({ attempts: tries, next_try_at })
        .in('id', ids);
      if (error) throw databaseFailed('the write of bout_name_arrivals', error);
    }
  }

  private async giveUp(notes: readonly NameNote[], cause: unknown): Promise<void> {
    captureApiException(cause, { door: 'referees/name-arrivals' });
    await tellArrivalCheckFailed(this.noticeDeps, notes[0]!.event_id, notes[0]!.id);
    await this.remind(notes);
    await this.forget(notes);
  }
}
