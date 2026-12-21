/**
 * referee-lock.service.ts — locking and unlocking the Event's referee board (ADR-019), and what each
 * would do, asked first. The route and a draft both come here. Neither asks who may do it: the caller
 * does.
 *
 * Locking tells every referee their duty. A duty that breaks an Impossible rule (the one checker,
 * ADR-016) refuses the lock, unless the organiser sends anyway over exactly the duties they were shown
 * (ruling 138). Discouraged duties never refuse it: each was confirmed when it was made.
 */
import { ConflictException, Injectable } from '@nestjs/common';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { SupabaseService } from '../supabase/supabase.service';
import { AssignmentBoardService, type RefereeConflictEntry } from './assignment-board.service';
import { DUTY_BOUT_COLUMNS, dutiesByUnit, groupDuties, type DutyOfUnit } from './duty-units';

/** What tells which duty a locked row is of. */
const LOCKED_COLUMNS = `id, person_id, role, pool_id, match_id, matches ( ${DUTY_BOUT_COLUMNS} )`;

/** An Impossible duty, with the key "send anyway" confirms it by. */
export type ImpossibleDuty = RefereeConflictEntry & { key: string };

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

@Injectable()
export class RefereeLockService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly notifications: NotificationSchedulerService,
    private readonly followNotifications: FollowNotificationSchedulerService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly board: AssignmentBoardService,
  ) {}

  /** What a lock would lock, and the Impossible duties it would refuse over. */
  async checkLock(eventId: string): Promise<DutyCount & { impossible: ImpossibleDuty[] }> {
    return {
      ...(await this.count(eventId, 'assigned')),
      impossible: await this.impossibleDuties(eventId),
    };
  }

  private async impossibleDuties(eventId: string): Promise<ImpossibleDuty[]> {
    const { conflicts } = await this.board.checkEvent(eventId);
    return conflicts
      .filter((c) => c.level === 'impossible')
      .map((c) => ({ ...c, key: lockDutyKey(c) }));
  }

  /**
   * Every assigned duty becomes confirmed, and its referee is told: once per duty, however many rows
   * hold it (`duty-units.ts`). `confirmed` counts the rows. 409 `referee_lock_impossible` with
   * the list, each duty with its `key`, while one of them is not among `confirmedDuties`: one the
   * organiser did not see refuses again, with the whole list.
   */
  async lock(
    eventId: string,
    confirmedDuties: readonly string[],
  ): Promise<{ confirmed: number; notificationsScheduled: number }> {
    const confirmed = new Set(confirmedDuties);
    const impossible = await this.impossibleDuties(eventId);
    if (impossible.some((c) => !confirmed.has(c.key))) {
      throw new ConflictException({
        code: 'referee_lock_impossible',
        message: `${impossible.length} referee assignment(s) break a rule that has no override`,
        conflicts: impossible,
      });
    }

    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .update({ status: 'confirmed' })
      .eq('event_id', eventId)
      .eq('status', 'assigned')
      .select(LOCKED_COLUMNS);
    // "Nothing was locked" would tell the organiser the referees were told.
    if (error) throw new Error(`Could not lock the referee assignments: ${error.message}`);

    const rows = (data ?? []) as unknown as DutyOfUnit[];
    const told = groupDuties(rows).filter((duty) => duty.live.length > 0);
    await Promise.all(
      told.flatMap(({ lead, live }) => [
        this.notifications.scheduleRefereeAssignmentStarting(lead.id),
        this.followNotifications.scheduleRefereeStarting(lead.id),
        this.notificationEvents.assignmentChanged(lead.id, { bouts: live.length }),
      ]),
    );
    return { confirmed: rows.length, notificationsScheduled: told.length };
  }

  /** What an unlock would reopen. Nobody is told. */
  checkUnlock(eventId: string): Promise<DutyCount> {
    return this.count(eventId, 'confirmed');
  }

  /**
   * The lock's own scope and filter, the other way. Nothing is sent and no alert is removed: each
   * "starting soon" waits in the queue and is dropped at its minute while its duty is unlocked
   * (`alert-still-wanted.ts`, ruling 220). The next lock sets the alerts again.
   */
  async unlock(eventId: string): Promise<{ reopened: number }> {
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .update({ status: 'assigned' })
      .eq('event_id', eventId)
      .eq('status', 'confirmed')
      .select('id');
    if (error) throw new Error(`Could not unlock the referee assignments: ${error.message}`);
    return { reopened: ((data as Array<{ id: string }> | null) ?? []).length };
  }

  private async count(eventId: string, status: 'assigned' | 'confirmed'): Promise<DutyCount> {
    const rows = await readEveryRowOfListOrFault<DutyOfUnit & Record<string, unknown>>(
      'the read of referee_assignments',
      ['pool', 'match'],
      (scopes) =>
        this.supabase.service
          .from('referee_assignments')
          .select('id, person_id, role, pool_id, match_id')
          .eq('event_id', eventId)
          .eq('status', status)
          .in('scope_type', scopes),
    );
    const duties = await dutiesByUnit(this.supabase.service, rows);
    return {
      duties: duties.length,
      referees: new Set(duties.map(([first]) => first!.person_id)).size,
    };
  }
}
