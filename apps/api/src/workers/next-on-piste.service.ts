import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { logReason } from '../common/log-reason';
import { SupabaseService } from '../modules/supabase/supabase.service';
import { hasFired } from './duty-alert-rings';
import { FollowNotificationSchedulerService } from './follow-notification-scheduler.worker';
import { nextStands, tellsNext } from './next-told';
import { buildNotificationJobId } from './notification-job-ids';
import { NOTIFICATION_QUEUE, NotificationSchedulerService } from './notification-scheduler.worker';
import { type AlertAbout, FIGHTERS_OWN, FOLLOWERS, type PisteAlert } from './piste-alerts';
import { inPlay, nextUp, type NextUp } from './piste-queue';
import { type Piste, type QueueBout, readPisteQueue, readPistesOf } from './read-piste-queue';

/**
 * How long "You are next" waits before it is sent. A pad that had no network sends its presses one by one:
 * the server sees bout 5 start a second before bout 6. The worker looks at the piste again as the message
 * fires, and by then bout 6 has started: its Fighters are not called to a bout fought ten minutes ago. A pad
 * that needs longer than this to send one whole bout again still calls them (named, not closed).
 */
export const NEXT_SETTLE_MS = 15_000;

/** Someone to tell, and whom the message is about. */
interface Reader {
  userId: string;
  about?: AlertAbout;
}

/** The next bout of a piste, as it is told now. */
interface Next extends NextUp<QueueBout> {
  piste: Piste;
  now: Date;
}

/**
 * "You are next on Piste 2" (rulings 1701, 1705 to 1708): the ONE thing to call when a piste moves on.
 *
 * A bout starts, ends, is voided, or gets another time or piste. The step does not ask what happened. It
 * reads the piste as it stands, finds the first bout that waits (`nextUp`), and tells its Fighters and who
 * follows them, unless they are told already (`next-told.ts`). So a call too many sends nothing twice.
 *
 * Who calls it: `ClockService`, where a bout is put in play; `MatchCompletionService`, for every way a bout
 * ends; `MatchAlertRefresherService`, for a bout that is moved, or whose Fighter has just become known.
 * `next-on-piste-coverage.test.ts` holds the first; the second has its own census (`di-wiring.regression`).
 *
 * It never fails its caller. The clock and the completion owner do not wait for it. The seam does, so that
 * this message is queued before the planned alerts: a write that places bouts waits for these reads, the
 * pairing of the next Swiss round as a bout ends among them. What it could not do is logged: the planned
 * alert still comes (ruling 1702).
 */
@Injectable()
export class NextOnPisteService {
  private readonly logger = new Logger(NextOnPisteService.name);

  constructor(
    @InjectQueue(NOTIFICATION_QUEUE) private readonly queue: Queue,
    private readonly supabase: SupabaseService,
    private readonly personal: NotificationSchedulerService,
    private readonly follows: FollowNotificationSchedulerService,
  ) {}

  /** These bouts moved the pistes they are on. Not waited for, and it never throws. */
  movedOn(...matchIds: string[]): void {
    void this.tellNextOf(matchIds);
  }

  /** The same, for a caller that waits. Each piste is looked at once, however many bouts are on it. */
  async tellNextOf(matchIds: readonly string[], now = new Date()): Promise<void> {
    try {
      const pistes = await readPistesOf(this.supabase.service, matchIds);
      await Promise.all(pistes.map((piste) => this.tellNextOn(piste, now)));
    } catch (err) {
      this.logger.warn(`Who is next was not told for ${matchIds[0]}: ${logReason(err)}`);
    }
  }

  private async tellNextOn(piste: Piste, now: Date): Promise<void> {
    try {
      const queue = await readPisteQueue(this.supabase.service, piste, now.toISOString());
      const next = nextUp(queue, now);
      if (!next) return;
      const at: Next = { ...next, piste, now };
      await this.bestEffort(piste, 'its Fighters', async () =>
        this.tell(FIGHTERS_OWN, await this.fightersOf(next.bout, inPlay(queue)), at),
      );
      await this.bestEffort(piste, 'who follows them', async () =>
        this.tell(FOLLOWERS, await this.followersOf(next.bout), at),
      );
    } catch (err) {
      this.logger.warn(`Who is next on piste ${piste.id} was not told: ${logReason(err)}`);
    }
  }

  /** One kind of reader does not stop the next. */
  private async bestEffort(piste: Piste, whom: string, tell: () => Promise<void>): Promise<void> {
    try {
      await tell();
    } catch (err) {
      this.logger.warn(`Next on piste ${piste.id}: ${whom} were not all told: ${logReason(err)}`);
    }
  }

  /** The Fighters of the next bout, but one who is fighting on that piste now: she is there. */
  private async fightersOf(bout: QueueBout, there: readonly QueueBout[]): Promise<Reader[]> {
    const accounts = await this.personal.claimedUsersByMatch([bout, ...there]);
    const fighting = new Set(there.flatMap(({ id }) => accounts.get(id) ?? []));
    const own = accounts.get(bout.id) ?? [];
    return own.filter((userId) => !fighting.has(userId)).map((userId) => ({ userId }));
  }

  /** Who follows one of them, though she is fighting on that piste now: they are not there. */
  private async followersOf(bout: QueueBout): Promise<Reader[]> {
    const followers = await this.follows.followersOfBout(bout);
    return followers.map(({ userId, fighter }) => ({ userId, about: { fighter } }));
  }

  /** Queue the message of each of these readers who is not told already. */
  private async tell(
    alert: PisteAlert,
    readers: readonly Reader[],
    { bout, held, piste, now }: Next,
  ): Promise<void> {
    const startsAt = String(bout.scheduled_at);
    const one = async ({ userId, about }: Reader): Promise<void> => {
      const sent = await this.queue.getJob(buildNotificationJobId(alert.next, bout.id, userId));
      // One that waits is looked at again as it fires.
      if (sent && !hasFired(sent)) return;
      if (nextStands(sent, { liceId: piste.id, startsAt, fighter: about?.fighter })) return;
      const planned = await this.queue.getJob(alert.plannedId(bout.id, userId));
      if (!tellsNext(planned, { held, startsAt, now })) return;
      await this.personal.sendImmediate(
        {
          kind: alert.next,
          entityId: bout.id,
          userId,
          // Worded as it is sent (`alert-at-piste.ts`).
          title: '',
          body: '',
          url: '/notifications',
          ...(about ? { about } : {}),
        },
        // Only a message that fired is replaced: of two steps at once, the queue keeps one job.
        { replace: Boolean(sent), delayMs: NEXT_SETTLE_MS },
      );
    };
    await Promise.all(readers.map(one));
  }
}
