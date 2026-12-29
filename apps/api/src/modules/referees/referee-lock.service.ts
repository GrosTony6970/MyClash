/**
 * referee-lock.service.ts — locking and unlocking the Event's referee board (ADR-019), and what each
 * would do, asked first. The route and a draft both come here. Neither asks who may do it: the caller
 * does.
 *
 * Locking tells every referee their duty. A duty that breaks an Impossible rule (the one checker,
 * ADR-016) refuses the lock, unless the organiser sends anyway over exactly the duties they were shown
 * (ruling 138). Discouraged duties never refuse it: each was confirmed when it was made.
 *
 * One question decides which duties refuse the lock, and who is told: is a bout of it still to come
 * (`toCome`)? With none, its last bout running or over, no button could change it, and there is nothing
 * to tell. One under way with a bout to come does refuse: the clash may be on that one.
 *
 * Who is told: whoever has a bout still to come, on a duty under way too, for it may have grown. A duty
 * held by the rows its last message told of is not told again (`lock-message.ts`); one whose rows were
 * made again is, the same person taken off and put back too. Its alert knows what it rang for
 * (`duty-alert-rings.ts`). One whose start moved by 15 minutes or more from what its referee was told, while
 * the board was unlocked, also gets the message that its duty moved, which names the new time; its lock
 * message, when it gets one, names none (`tell`, controller rulings K3, K3b).
 */
import { createHash } from 'node:crypto';
import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { logReason } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { dutyRings } from '../../workers/alert-visibility';
import { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  AssignmentBoardService,
  type AssignmentBoard,
  type ManualAssignmentDto,
  type RefereeConflictEntry,
} from './assignment-board.service';
import {
  boardUnitOf,
  type DutyGroup,
  dutyMessage,
  groupDuties,
  type DutyOfUnit,
} from './duty-units';
import type { DutyStanding } from './unit-places';

/**
 * An Impossible duty, with the key "send anyway" confirms it by, and where it stands: one with no bout
 * still to come does not refuse the lock.
 */
export type ImpossibleDuty = RefereeConflictEntry & { key: string } & DutyStanding;

type DutyRow = DutyOfUnit & Record<string, unknown>;

/** Why a lock would tell somebody nothing: every duty of theirs is so. */
export type NotTold = 'no_account' | 'not_public' | 'nothing_to_come';

/** One duty they are told of is enough; else one still to come says why better than one that is over. */
const TOLD_FIRST = [true, 'no_account', 'not_public', 'nothing_to_come'] as const;

/** Somebody the lock is about: whether it tells them of one duty at least, or why of none. */
export interface LockedReferee {
  personId: string;
  told: true | NotTold;
}

/** What a lock would do, asked before it. */
export interface LockCheck extends DutyCount {
  /** The Impossible duties it refuses over. */
  impossible: ImpossibleDuty[];
  /** Everybody with a duty it would lock. */
  people: LockedReferee[];
  /**
   * The duties of somebody with an account, still to come, in a Tournament that is not public: they are told
   * when it is published (`lockedDutiesPublished`, ruling 186).
   */
  dutiesNotPublic: number;
  /** The places that would stay without a referee. */
  emptyPlaces: number;
  /** Names the duties counted here, by the live rows that hold them. */
  dutiesKey: string;
}

/** Duties and people, as they are counted on the board: a crew of nine rows is one duty. */
export interface DutyCount {
  duties: number;
  referees: number;
}

/**
 * One Impossible duty as the organiser saw it: the unit, the person, the role, and each
 * Impossible reason with what it was against. A duty that turned red after the list was
 * shown, or gained a reason, has a key nobody confirmed. The page sends keys back unread.
 */
function lockDutyKey(entry: RefereeConflictEntry): string {
  const reasons = entry.reasons
    .filter((r) => r.level === 'impossible')
    .map((r) => `${r.code}:${r.against?.id ?? ''}`)
    .sort();
  return [entry.unitId, entry.personId, entry.role, ...reasons].join('|');
}

/** The rows as duties, those left on a voided bout alone in none. */
const liveDuties = (rows: readonly DutyRow[]): DutyGroup<DutyRow>[] =>
  groupDuties(rows).filter(({ live }) => live.length > 0);

const countOf = (duties: readonly DutyGroup<DutyRow>[]): DutyCount => ({
  duties: duties.length,
  referees: new Set(duties.map(({ lead }) => lead.person_id)).size,
});

/** The rows are read by id: the same ones make the same key. */
const keyOfRows = (rows: readonly DutyRow[]): string =>
  createHash('sha256')
    .update(rows.map((row) => row.id).join(' '))
    .digest('hex');

@Injectable()
export class RefereeLockService {
  private readonly logger = new Logger(RefereeLockService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationSchedulerService,
    private readonly followNotifications: FollowNotificationSchedulerService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly board: AssignmentBoardService,
  ) {}

  /**
   * What a lock would lock, over which Impossible duties it refuses, and whom it would tell. Somebody it
   * would tell may get no message all the same: one told of the same duty already gets no second one.
   */
  async checkLock(eventId: string): Promise<LockCheck> {
    const { impossible, standingOf, emptyPlaces } = await this.checkEvent(eventId);
    const duties = liveDuties(await this.rowsToTell(eventId));
    const accounts = await this.accountsOf(duties.map(({ lead }) => lead.person_id!));
    const toldOf = ({ lead }: DutyGroup<DutyRow>): true | NotTold => {
      if (!accounts.has(lead.person_id!)) return 'no_account';
      if (!standingOf(lead.id).toCome) return 'nothing_to_come';
      return dutyRings(lead) || 'not_public';
    };
    const byPerson = new Map<string, Set<true | NotTold>>();
    for (const duty of duties) {
      const personId = duty.lead.person_id!;
      byPerson.set(personId, (byPerson.get(personId) ?? new Set()).add(toldOf(duty)));
    }
    return {
      ...countOf(duties),
      impossible,
      people: [...byPerson].map(([personId, all]) => ({
        personId,
        told: TOLD_FIRST.find((told) => all.has(told))!,
      })),
      dutiesNotPublic: duties.filter((duty) => toldOf(duty) === 'not_public').length,
      emptyPlaces,
      dutiesKey: keyOfRows(duties.flatMap(({ live }) => live)),
    };
  }

  /** The Impossible duties a lock refuses over: those with a bout still to come. */
  private async checkEvent(eventId: string) {
    const { conflicts, standing, emptyPlaces } = await this.board.checkEvent(eventId);
    /** A duty the board does not show (a piste's, or one written since) waits. */
    const standingOf = (rowId: string): DutyStanding =>
      standing.get(rowId) ?? { progress: 'waiting', toCome: true };
    const impossible: ImpossibleDuty[] = conflicts
      .filter((c) => c.level === 'impossible')
      .map((c) => ({ ...c, key: lockDutyKey(c), ...standingOf(c.assignmentId) }))
      .filter((duty) => duty.toCome);
    return { impossible, standingOf, emptyPlaces };
  }

  /**
   * Every assigned duty becomes confirmed, and its referee is told: once per duty, however many rows
   * hold it (`duty-units.ts`), and only of a duty with a bout still to come. 409
   * `referee_lock_impossible` with the list, each duty with its `key`, while one of them is not among
   * `confirmedDuties`: one the organiser did not see refuses again, with the whole list.
   *
   * `confirmed` counts the rows. Once they are locked nothing is an error any more: `notTold` is how
   * many duties could not be sent, and the next lock after an unlock sends those again. Rows written
   * between the read and the lock are locked and nobody is told, so they count there too, one by one:
   * only their number is known. Another lock that landed between the two leaves nothing to confirm here,
   * and it told them: `confirmed` is 0, and nobody is told twice.
   */
  async lock(
    eventId: string,
    confirmedDuties: readonly string[],
  ): Promise<{ confirmed: number; notificationsScheduled: number; notTold: number }> {
    const seen = new Set(confirmedDuties);
    const { impossible, standingOf } = await this.checkEvent(eventId);
    if (impossible.some((c) => !seen.has(c.key))) {
      throw new ConflictException({
        code: 'referee_lock_impossible',
        message: `${impossible.length} referee assignment(s) break a rule that has no override`,
        conflicts: impossible,
      });
    }

    const rows = await this.rowsIn(eventId, 'assigned');
    const { count, error } = await this.supabase.service
      .from('referee_assignments')
      .update({ status: 'confirmed' }, { count: 'exact' })
      .eq('event_id', eventId)
      .eq('status', 'assigned');
    // "Nothing was locked" would tell the organiser the referees were told.
    if (error) throw new Error(`Could not lock the referee assignments: ${error.message}`);
    const confirmed = count ?? 0;

    const toTell =
      confirmed === 0 ? [] : liveDuties(rows).filter(({ lead }) => standingOf(lead.id).toCome);
    const told = (await Promise.all(toTell.map((duty) => this.tell(duty)))).filter(Boolean).length;
    return {
      confirmed,
      notificationsScheduled: told,
      notTold: toTell.length - told + Math.max(0, confirmed - rows.length),
    };
  }

  /**
   * One assignment on a locked board (UX U4): a referee twists an ankle at 11:00. The lock stays and holds
   * the new duty, in one database transaction (0365), so a failure leaves the board as it was. It asks
   * nothing of the other duties: a red one the organiser sent anyway (ruling 138) stays sent, and the door
   * of the new one refuses an Impossible duty itself.
   *
   * Who is told: each duty of the unit with a row that was not there before. That is the new referee, and
   * one whose Pool duty is now some of its bouts.
   *
   * THE RACE. Tom may change another crew between the read and the write: his new duty is not in `before`
   * either, and his own call tells it. So only this unit's, and in it only the person picked and those who
   * were there.
   */
  async assignThroughLock(
    eventId: string,
    pick: ManualAssignmentDto,
  ): Promise<AssignmentBoard & { notTold: number }> {
    const read = await Promise.all([
      this.rowsIn(eventId, 'confirmed'),
      this.rowsIn(eventId, 'assigned'),
    ]);
    const rows = read.flat();
    const before = new Set(rows.map((row) => row.id));
    const ofUnit = (row: DutyRow) => boardUnitOf(row) === pick.poolId;
    const people = new Set([pick.personId, ...rows.filter(ofUnit).map((row) => row.person_id)]);
    await this.board.writeManual(eventId, pick, true);
    const notTold = await this.tellNew(
      eventId,
      (row) => !before.has(row.id) && ofUnit(row) && people.has(row.person_id),
    );
    return { ...(await this.board.getBoard(eventId)), notTold };
  }

  /**
   * Tells the locked duties that hold a row this change made; how many could not be told. The duty is
   * saved and locked, so nothing is an error any more: what cannot be read is counted as not told, and a
   * standing that cannot be read tells them.
   */
  private async tellNew(eventId: string, isNew: (row: DutyRow) => boolean): Promise<number> {
    try {
      const written = liveDuties(await this.rowsIn(eventId, 'confirmed')).filter(({ live }) =>
        live.some(isNew),
      );
      if (written.length === 0) return 0;
      const checked = await this.checkEvent(eventId).catch((error: unknown) => {
        this.logger.warn(`Standing of the new duties not read: ${logReason(error)}`);
        return null;
      });
      const toTell = written.filter(({ lead }) => checked?.standingOf(lead.id).toCome ?? true);
      const told = await Promise.all(toTell.map((duty) => this.tell(duty)));
      return told.filter((sent) => !sent).length;
    } catch (error) {
      this.logger.warn(`The new referee of event ${eventId} was not told: ${logReason(error)}`);
      return 1;
    }
  }

  /**
   * One duty's message and its two "starting soon". False when one failed; the log says why. Two failures
   * are only in the log, never in `notTold`: an alert whose own read of the duty or of its bouts failed
   * is left as it was by its scheduler, which answers nothing.
   *
   * The message that its bouts moved while the plan was unlocked first, and alone (controller rulings K3, K3b):
   * it reads what its referee was told from the alerts of the last lock, which the next step sets again, or
   * from the last message. Marie unlocks, moves Pool 5 from 14:00 to 16:00 and locks again: Zoé is told it now
   * starts at 16:00, by the rule of a retime (15 minutes or more). The lock message goes whatever that one does:
   * it says the duty changed, and names no time.
   */
  private async tell(duty: DutyGroup<DutyRow>): Promise<boolean> {
    const { lead } = duty;
    const sent = [
      ...(await Promise.allSettled([this.notifications.scheduleRefereeAssignmentMoved(lead.id)])),
      ...(await Promise.allSettled([
        this.notificationEvents.assignmentChanged(lead.id, { about: dutyMessage(duty) }),
        this.notifications.scheduleRefereeAssignmentStarting(lead.id),
        this.followNotifications.scheduleRefereeStarting(lead.id),
      ])),
    ];
    const failed = sent.filter((one) => one.status === 'rejected');
    for (const { reason } of failed) {
      this.logger.warn(
        `Lock of duty ${lead.id}: a message or an alert was not sent: ${logReason(reason)}`,
      );
    }
    return failed.length === 0;
  }

  /**
   * What an unlock would reopen. Nobody is told. `isLocked`: there is something to reopen, were it only a
   * row on a voided bout, which is no duty and still keeps the board locked.
   */
  async checkUnlock(eventId: string): Promise<DutyCount & { isLocked: boolean }> {
    const rows = await this.rowsIn(eventId, 'confirmed');
    return { ...countOf(liveDuties(rows)), isLocked: rows.length > 0 };
  }

  /**
   * The lock's own scope and filter, the other way. Nothing is sent and no alert is removed: each
   * "starting soon" waits in the queue and is dropped at its minute while its duty is unlocked
   * (`alert-still-wanted.ts`, ruling 220). The next lock sets the alerts again, and tells the moves made
   * meanwhile (`tell`).
   *
   * THE RACE. "Change a referee" on the Live board (0365) may be writing: this waits for the rows it holds,
   * and does not see the one it makes, which alone would keep the board locked. So it asks until nothing is
   * left, three times at most: each more takes another change in the same instant. A Lock pressed by
   * somebody else between two turns, milliseconds apart, is opened too: the last word is this one's.
   */
  async unlock(eventId: string): Promise<{ reopened: number }> {
    let reopened = 0;
    for (let turn = 0; turn < 3; turn += 1) {
      const opened = await this.openLocked(eventId);
      reopened += opened;
      if (opened === 0) break;
    }
    return { reopened };
  }

  private async openLocked(eventId: string): Promise<number> {
    const { count, error } = await this.supabase.service
      .from('referee_assignments')
      .update({ status: 'assigned' }, { count: 'exact' })
      .eq('event_id', eventId)
      .eq('status', 'confirmed');
    if (error) throw new Error(`Could not unlock the referee assignments: ${error.message}`);
    return count ?? 0;
  }

  /** The assigned duty rows of the Event, page after page, with what says whether each is public. */
  private rowsToTell(eventId: string): Promise<DutyRow[]> {
    return readEveryRowOfListOrFault<DutyRow>(
      'the read of referee_assignments',
      ['assigned'],
      (statuses) =>
        this.supabase.service
          .from('referee_assignments')
          // One plain string: the schema conformance scan does not read a template.
          .select(
            'id, person_id, role, pool_id, match_id, events(status), pools(phases(tournaments(status, events(status)))), matches(pool_id, swiss_round_id, lice_id, status, phases(tournaments(status, events(status))))',
          )
          .eq('event_id', eventId)
          .in('status', statuses),
    );
  }

  /** Who of these people has an account: the lock message goes to it (ruling 201). */
  private async accountsOf(personIds: readonly string[]): Promise<Set<string>> {
    const rows = await readEveryRowOfListOrFault<{ id: string; claimed_by_user_id: string | null }>(
      'the read of global_persons',
      [...new Set(personIds)],
      (ids) =>
        this.supabase.service.from('global_persons').select('id, claimed_by_user_id').in('id', ids),
    );
    return new Set(rows.flatMap((row) => (row.claimed_by_user_id ? [row.id] : [])));
  }

  /** Every duty row of the Event in this status, page after page. */
  private rowsIn(eventId: string, status: 'assigned' | 'confirmed'): Promise<DutyRow[]> {
    return readEveryRowOfListOrFault<DutyRow>(
      'the read of referee_assignments',
      [status],
      (statuses) =>
        this.supabase.service
          .from('referee_assignments')
          // One plain string: the schema conformance scan does not read a template.
          .select(
            'id, person_id, role, pool_id, match_id, matches ( pool_id, swiss_round_id, lice_id, status )',
          )
          .eq('event_id', eventId)
          .in('status', statuses),
    );
  }
}
