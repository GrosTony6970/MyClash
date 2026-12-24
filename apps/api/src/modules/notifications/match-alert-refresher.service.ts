import { Injectable, Logger } from '@nestjs/common';
import { inListChunks } from '../../common/postgrest-in-list';
import { FollowNotificationSchedulerService } from '../../workers/follow-notification-scheduler.worker';
import { NextOnPisteService } from '../../workers/next-on-piste.service';
import {
  newSideKey,
  NotificationSchedulerService,
} from '../../workers/notification-scheduler.worker';
import { groupAlertDuties } from '../referees/duty-units';
import { SupabaseService } from '../supabase/supabase.service';
import { lockedDutiesOfBouts, lockedDutiesOfPools, type LockedDuty } from './duties-of-bouts';

/** A read of locked duties, by bouts or by Pools: `IN_LIST_MAX` ids at a time. */
type DutyRead = (db: SupabaseService['service'], ids: readonly string[]) => Promise<LockedDuty[]>;

/**
 * The one thing to call after writing `matches.scheduled_at` or
 * `matches.lice_id`.
 *
 * TWO FIELDS, not one. A queued "your fight starts in 10 minutes" is timed off
 * the slot the fight had when the job was created, and its sentence NAMES the
 * piste — "… fights in 10 min — Pool 3 vs Dupont on Piste 2". Both are frozen
 * into the job body at enqueue.
 *
 * Move the fight in the clock and the job does not move with it; it fires at the
 * old minute, for a fight that is now somewhere else. Unschedule the fight and
 * it fires for a fight that is nowhere at all.
 *
 * Move the fight between PISTES and nothing fires at the wrong moment: the alert
 * arrives on time and sends the competitor to a piste they have left. That is
 * the harder half to notice, and it is why the piste came second.
 *
 * Nine places in this API wrote a match's time and ONE told the queue. Three
 * more wrote its piste and none did. That is not twelve oversights, it is a
 * missing seam: nothing connected writing either field to the alerts built from
 * them, so every new write path started life broken. This is that seam, and
 * `match-alert-coverage.test.ts` reds when a new UPDATE or UPSERT of them appears without it.
 * It sees no insert and no delete: the bout made with a time and the bouts deleted from a Pool
 * that stays (`refreshPools`) were found by hand.
 *
 * TWO FAMILIES FOR A BOUT, both always. The fighter's own alert and their followers' are
 * separate queues built by separate services, and a caller that remembers one
 * and forgets the other is the exact half-fixed shape
 * `MatchesService.scheduleMatch` had for months — nothing looked wrong, because
 * the half that worked was the half anybody testing by hand would check.
 *
 * BEST EFFORT, DELIBERATELY. Both calls swallow their own read errors. A
 * schedule write that succeeded must not be reported as failed because Redis
 * was briefly unreachable — the operator would retry a move that already
 * landed. A missed alert is worse than nothing and better than a board that
 * refuses to save.
 *
 * A THIRD FAMILY: THE REFEREES' DUTIES (operator rulings 220, 221). A duty
 * starts at the earliest placed bout it covers, so a bout that moves can move
 * the "your duty starts soon" of its referees and of their followers. Those
 * alerts used to be set at the lock and never again: a Pool moved to the
 * afternoon still rang its referees in the morning. `refreshDuties` hands the
 * LOCKED duties of the moved bouts to both duty schedulers, which read in
 * sets: a crew on a Swiss round is one row per bout and role, and a day
 * delayed can touch a thousand of them. The referee whose bouts moved by 15
 * minutes or more is also told so, once the moves stop (ruling 1073,
 * `workers/duty-move-notice.ts`); no caller knows, and none is asked.
 */
@Injectable()
export class MatchAlertRefresherService {
  private readonly logger = new Logger(MatchAlertRefresherService.name);

  constructor(
    private readonly personal: NotificationSchedulerService,
    private readonly follows: FollowNotificationSchedulerService,
    private readonly supabase: SupabaseService,
    private readonly nextOnPiste: NextOnPisteService,
  ) {}

  /**
   * Bring the alerts in line with what these bouts now say: the two bout families, then the
   * referees' duties.
   *
   * Pass EVERY id the write touched, including ones whose time was cleared:
   * clearing is a reschedule, and both services cancel on a null time. A
   * piste-only change goes through here too — the body is rebuilt whole, so
   * there is no per-field variant to remember.
   *
   * `IN_LIST_MAX` bouts at a time. Each bout family reads its bouts, and then their
   * fighters' registrations, by id in the URL. A day cleared from the board
   * names every bout of the day, and a read that outgrew the URL would fail —
   * silently, being best effort — and leave the alert of every cleared bout
   * queued. This bounds the bout read at `IN_LIST_MAX` ids and the registration
   * read at twice that (two a bout); it does not bound a family's own later
   * reads, such as the followers' preferences. The duties are handed in pieces of
   * the same size, for the same reason: their referees' holders are read by id.
   *
   * Last, who is next on the pistes they are on now (`NextOnPisteService`), and nobody waits for it: the
   * pairing of a Swiss round comes through here inside the pad's save. One phone still rings once: "You are
   * next" looks at the planned alert as it fires. The piste a bout LEFT is not known here: its next Start or
   * End tells.
   */
  async refresh(matchIds: readonly string[]): Promise<void> {
    const ids = Array.from(new Set(matchIds.filter(Boolean)));
    for (const chunk of inListChunks(ids)) {
      await this.personal.scheduleMatchStartingMany(chunk);
      await this.follows.scheduleMatchStartingMany(chunk);
    }
    await this.refreshDuties(ids, lockedDutiesOfBouts);
    if (ids.length > 0) this.nextOnPiste.movedOn(...ids);
  }

  /**
   * The one thing to call when only NAMES entered bouts that keep their time and piste (the worker's
   * check of new names): the alerts of the sides named here, and of nobody else who was told already.
   * A bout placed before its Fighters were known had nobody to tell. It may be the next one of its piste
   * already, so who is next is asked last, as in `refresh`. No duty is asked: a name moves no duty's start.
   */
  async refreshNames(
    names: ReadonlyArray<{ matchId: string; registrationId: string }>,
  ): Promise<void> {
    const newSides = new Set(names.map((name) => newSideKey(name.matchId, name.registrationId)));
    const now = new Date();
    const ids = [...new Set(names.map((name) => name.matchId))];
    for (const chunk of inListChunks(ids)) {
      await this.personal.scheduleMatchStartingMany(chunk, now, { newSides });
      await this.follows.scheduleMatchStartingMany(chunk, now, undefined, { newSides });
    }
    this.nextOnPiste.movedOn(...ids);
  }

  /**
   * The one thing to call after DELETING bouts of a Pool that stays, whether new ones are made
   * or not: the duty family alone, by Pool.
   *
   * A duty on a Pool starts at the Pool's earliest placed bout. A member added or removed makes
   * the Pool's bouts again with no time, and a force-deleted Fighter takes their bouts along: the
   * duty then starts later, or has no start, and its alert would still ring at the old minute.
   * The bouts that went cannot be named to `refresh`, so their Pools are. Their own bout alerts
   * need nothing: one about a bout that is gone rings for nobody (`alert-visibility.ts`), and a
   * duty on such a bout went with it (0179).
   *
   * The race, not closed: nothing puts two refreshes of one Pool in order. This one can read
   * "no bout placed" while a planner's write places the new bouts and sets the alert, and then
   * remove it. The same holds between two calls of `refresh`.
   */
  async refreshPools(poolIds: ReadonlyArray<string | null>): Promise<void> {
    const ids = Array.from(new Set(poolIds.filter((id): id is string => Boolean(id))));
    await this.refreshDuties(ids, lockedDutiesOfPools);
  }

  /**
   * The duty family: the alerts of the locked duties these bouts or Pools start, each duty once. A
   * duty held bout by bout is handed whole: a piece never cuts one in two (`groupAlertDuties`).
   *
   * Nothing here fails the write that changed the bouts. A failed read of the duties is warned,
   * and their alerts stay as they were. A scheduler that throws (the queue down, or a job being
   * sent at that instant, which cannot be removed) is warned too: some alerts of that piece were
   * not set, the others were. An unlocked duty is not asked: it rings for nobody, and the next
   * lock sets its alerts.
   */
  private async refreshDuties(ids: readonly string[], read: DutyRead): Promise<void> {
    const duties = await this.dutiesOf(ids, read);
    const now = new Date();
    for (const groups of inListChunks(groupAlertDuties(duties))) {
      const piece = groups.flatMap((duty) => duty.rows);
      // First, and alone: it reads where the bouts were from the alerts that the next two set again.
      await this.bestEffort('the messages that they moved', () =>
        this.personal.scheduleRefereeDutiesMoved(piece, now),
      );
      await Promise.all([
        this.bestEffort("the referees' own", () =>
          this.personal.scheduleRefereeDutiesStarting(piece, now),
        ),
        this.bestEffort("their followers'", () =>
          this.follows.scheduleRefereeDutiesStarting(piece, now),
        ),
      ]);
    }
  }

  /** The locked duties `read` finds, each once; none (warned) when they cannot be read. */
  private async dutiesOf(ids: readonly string[], read: DutyRead): Promise<LockedDuty[]> {
    const duties = new Map<string, LockedDuty>();
    try {
      for (const chunk of inListChunks(ids)) {
        for (const duty of await read(this.supabase.service, chunk)) {
          duties.set(duty.id, duty);
        }
      }
    } catch (err) {
      this.warn(
        'The referee duties of the changed bouts are unreadable; their alerts stay as they were',
        err,
      );
      return [];
    }
    return [...duties.values()];
  }

  private async bestEffort(whose: string, set: () => Promise<void>): Promise<void> {
    try {
      await set();
    } catch (err) {
      this.warn(`The duty alerts of the changed bouts were not all set (${whose})`, err);
    }
  }

  private warn(what: string, err: unknown): void {
    this.logger.warn(`${what}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
