import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import type { ScheduleChangeKind } from '@myclash/types';
import { assertCanManageEvent } from '../../../common/auth/event-authz';
import { ANONYMOUS_USER_ID } from '../../../common/auth/request-user';
import { databaseFailed } from '../../../common/database-failed';
import { captureApiException } from '../../../common/observability/sentry';
// Value imports, not `import type`, which erases the DI metadata.
import { OrganizationsService } from '../../organizations/organizations.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { isNothing, joined, planChange, type Plan, type PlanChange } from './plan-change';
import { readPlan } from './read-plan';

/** How many changes Undo goes back (ruling 1860). */
export const CHANGES_KEPT = 20;

/**
 * How long a door waits for the one before it. A Generate of a big Event takes some seconds. A database
 * call that never answers must not close the plan of the Event: the next door then runs beside it.
 */
export const TURN_MS = 60_000;

/** Who changes the plan of which Event, and what they do. */
export interface ChangeOfPlan {
  eventId: string;
  userId: string;
  kind: ScheduleChangeKind;
  /** The requests of one gesture are one change: the break window sends up to three. */
  gesture?: string | undefined;
}

/**
 * The recorder behind Undo on the schedule board (rulings 1860 to 1863). Every door that changes the
 * plan runs inside `record`, which reads the plan before and after, and keeps the rows that differ. The
 * door does not say what it moved: the browser did, and forgot the bouts that made room.
 *
 * THE RACE, named: two organisers change one Event at once. The recorded doors of an Event run one after
 * the other in this process (there is one API process), so a change of one person never lands between
 * the two reads of another's. A write that is not the board's (a piste changed on the page of a bout)
 * can still land there, and is then part of the change.
 */
@Injectable()
export class ScheduleChangesService {
  private readonly logger = new Logger(ScheduleChangesService.name);
  /** The last recorded door of each Event, while one is running. */
  private readonly running = new Map<string, Promise<unknown>>();

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /** Runs `door`, and keeps what it changed. A door that fails halfway is recorded too. */
  async record<T>(change: ChangeOfPlan, door: () => Promise<T>): Promise<T> {
    // Asked here too, before the reads: they are not for a stranger to start.
    await this.assertMayPlan(change.eventId, change.userId);
    return this.inTurn(change.eventId, async () => {
      const before = await readPlan(this.supabase.service, change.eventId);
      try {
        return await door();
      } finally {
        await this.keep(change, before);
      }
    });
  }

  /** Who may change the plan of an Event, and so undo a change of it: an editor of its club. */
  async assertMayPlan(eventId: string, userId: string): Promise<void> {
    if (userId === ANONYMOUS_USER_ID) throw new UnauthorizedException('Organizer session required');
    await assertCanManageEvent({ supabase: this.supabase, orgs: this.orgs }, eventId, userId);
  }

  /** Runs `job` once every door of this Event that came before it has ended, or ran for `TURN_MS`. */
  inTurn<T>(eventId: string, job: () => Promise<T>): Promise<T> {
    const before = this.running.get(eventId) ?? Promise.resolve();
    const mine = before.then(job);
    const over: Promise<unknown> = before
      .then(() => this.endedOrLate(mine))
      .then(() => {
        if (this.running.get(eventId) === over) this.running.delete(eventId);
      });
    this.running.set(eventId, over);
    return mine;
  }

  /** Counted from the start of the door, so a door that waited long is not cut short by the next. */
  private async endedOrLate(door: Promise<unknown>): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), TURN_MS);
    });
    const first = await Promise.race([door.catch(() => undefined), late]);
    clearTimeout(timer);
    if (first === 'late')
      this.logger.warn('a change of the plan did not end: the next one runs beside it');
  }

  /**
   * The plan has changed by now, so a change that cannot be kept fails nothing: Undo then offers the one
   * before it. It is reported.
   */
  private async keep(change: ChangeOfPlan, before: Plan): Promise<void> {
    try {
      const now = planChange(before, await readPlan(this.supabase.service, change.eventId));
      if (isNothing(now)) return;
      if (!(await this.joinedToItsGesture(change, now))) await this.add(change, now);
    } catch (fault) {
      this.logger.error('a change of the plan was not kept for Undo');
      captureApiException(fault, { door: 'schedule-changes', kind: change.kind });
    }
  }

  /** The change its gesture already made, with this one in it. False: this is the first of its gesture. */
  private async joinedToItsGesture(change: ChangeOfPlan, now: PlanChange): Promise<boolean> {
    if (!change.gesture) return false;
    const table = () => this.supabase.service.from('schedule_changes');
    const { data, error } = await table()
      .select('id, bars, bouts')
      .eq('event_id', change.eventId)
      .eq('user_id', change.userId)
      .eq('gesture', change.gesture)
      .is('undone_at', null)
      .maybeSingle();
    if (error) throw databaseFailed('the read of schedule_changes', error);
    if (!data) return false;
    const first = data as unknown as PlanChange & { id: string };
    const { bars, bouts } = joined(first, now);
    const { error: failed } = isNothing({ bars, bouts })
      ? await table().delete().eq('id', first.id)
      : await table().update({ kind: change.kind, bars, bouts }).eq('id', first.id);
    if (failed) throw databaseFailed('the write of schedule_changes', failed);
    return true;
  }

  /** A new change: nothing is left to do again, and the oldest one past the limit goes. */
  private async add(
    { eventId, userId, kind, gesture }: ChangeOfPlan,
    { bars, bouts }: PlanChange,
  ): Promise<void> {
    const table = () => this.supabase.service.from('schedule_changes');
    const { error } = await table().insert({
      event_id: eventId,
      user_id: userId,
      kind,
      gesture: gesture ?? null,
      bars,
      bouts,
    });
    if (error) throw databaseFailed('the write of schedule_changes', error);

    const { error: redoFailed } = await table()
      .delete()
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .not('undone_at', 'is', null);
    if (redoFailed) throw databaseFailed('the write of schedule_changes', redoFailed);

    const { data: old, error: oldFailed } = await table()
      .select('id')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .range(CHANGES_KEPT, CHANGES_KEPT + 100);
    if (oldFailed) throw databaseFailed('the read of schedule_changes', oldFailed);
    const ids = ((old ?? []) as Array<{ id: string }>).map((row) => row.id);
    if (ids.length === 0) return;
    const { error: dropFailed } = await table().delete().in('id', ids);
    if (dropFailed) throw databaseFailed('the write of schedule_changes', dropFailed);
  }
}
