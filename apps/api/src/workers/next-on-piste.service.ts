import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { logReason } from '../common/log-reason';
import { SupabaseService } from '../modules/supabase/supabase.service';
import { hasFired } from './duty-alert-rings';
import { nextStands, tellsNext } from './next-told';
import { buildNotificationJobId } from './notification-job-ids';
import { NOTIFICATION_QUEUE, NotificationSchedulerService } from './notification-scheduler.worker';
import { inPlay, nextUp, type NextUp } from './piste-queue';
import { type Piste, type QueueBout, readPisteQueue, readPistesOf } from './read-piste-queue';

/**
 * How long "You are next" waits before it is sent. A pad that had no network sends its presses one by one:
 * the server sees bout 5 start a second before bout 6. The worker looks at the piste again as the message
 * fires, and by then bout 6 has started: its Fighters are not called to a bout fought ten minutes ago. A pad
 * that needs longer than this to send one whole bout again still calls them (named, not closed).
 */
export const NEXT_SETTLE_MS = 15_000;

/**
 * "You are next on Piste 2" (rulings 1701, 1705 to 1708): the ONE thing to call when a piste moves on.
 *
 * A bout starts, ends, is voided, or gets another time or piste. The step does not ask what happened. It
 * reads the piste as it stands, finds the first bout that waits (`nextUp`), and tells its Fighters, unless
 * they are told already (`next-told.ts`). So a call too many sends nothing twice.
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
      if (next) await this.tellFighters(piste, next, inPlay(queue), now);
    } catch (err) {
      this.logger.warn(`Who is next on piste ${piste.id} was not told: ${logReason(err)}`);
    }
  }

  /** The Fighters of the next bout, but one who is fighting on that piste now: she is there. */
  private async tellFighters(
    piste: Piste,
    { bout, held }: NextUp<QueueBout>,
    there: readonly QueueBout[],
    now: Date,
  ): Promise<void> {
    const accounts = await this.personal.claimedUsersByMatch([bout, ...there]);
    const fighting = new Set(there.flatMap(({ id }) => accounts.get(id) ?? []));
    const startsAt = String(bout.scheduled_at);
    for (const userId of accounts.get(bout.id) ?? []) {
      if (fighting.has(userId)) continue;
      const sent = await this.queue.getJob(buildNotificationJobId('match_next', bout.id, userId));
      // One that waits is looked at again as it fires.
      if (sent && !hasFired(sent)) continue;
      if (nextStands(sent, { liceId: piste.id, startsAt })) continue;
      const planned = await this.queue.getJob(
        buildNotificationJobId('match_starting', bout.id, userId),
      );
      if (!tellsNext(planned, { held, startsAt, now })) continue;
      await this.personal.sendImmediate(
        // Worded as it is sent (`alert-at-piste.ts`).
        {
          kind: 'match_next',
          entityId: bout.id,
          userId,
          title: '',
          body: '',
          url: '/notifications',
        },
        // Only a message that fired is replaced: of two steps at once, the queue keeps one job.
        { replace: Boolean(sent), delayMs: NEXT_SETTLE_MS },
      );
    }
  }
}
