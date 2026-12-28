/**
 * recap-ready.worker.ts — "Your recap is ready" (rulings 1906, 1913, 1914, 1925, 1928)
 *
 * The Open des Deux Rives ends on Sunday. On Monday at 09:00, on the Event's own clock, everybody with an account
 * who did something there is told once that their recap is ready. The last day decides and not the status, so an
 * Event completed, put back in play or archived by hand is told of too. A club night, a test Event and a draft
 * tell nobody, and nobody who was disqualified at the Event is told.
 *
 * Nothing is stored. The window holds three runs, so a worker that was down catches up at the next one; one that
 * starts after the last :05 of the window tells nobody. The queue keeps a sent notice for a day under the Event
 * and the account, so the later runs send nothing twice. A notice that failed is sent again by the next run, and
 * an Event whose addresses cannot be read waits for it whole: a notice queued with no address would count as
 * sent. Who has a recap, and was not disqualified, is decided here, as it is queued. The person's switches are read
 * as it is sent: a notice dropped then, because "Your recap" is off, holds its id for that day.
 *
 * Queue name: "recap-ready"
 * Job: "sweep", hourly at :05 UTC. A failed run fails its job, so Sentry hears of it; the queue is on the
 * runtime-health card.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectQueue, Processor } from '@nestjs/bullmq';
import { addDays, dayStartUtcIso } from '@myclash/time';
import { Job, Queue } from 'bullmq';
import { isPublicEvent } from '../common/auth/event-read-gate';
import { databaseFailed } from '../common/database-failed';
import { eventZone, unknownZoneWarning } from '../common/event-clock';
import { logReason, OwnWordsError } from '../common/log-reason';
import { accountEmailsOrFault } from '../modules/notifications/account-emails';
import { recapReady } from '../modules/notifications/notice-texts/notice-texts';
import { isReady, partKey } from '../modules/recap/recap-parts';
import { RecapPartsService } from '../modules/recap/recap-parts.service';
import { SupabaseService } from '../modules/supabase/supabase.service';
import { utcCron } from './cron-zone';
import {
  NotificationSchedulerService,
  type ScheduledNotificationJob,
} from './notification-scheduler.worker';
import { SentryReportingWorkerHost } from './sentry-reporting-worker-host';

export const RECAP_READY_QUEUE = 'recap-ready';
export const RECAP_READY_SWEEP = 'sweep';

/** The hours of the morning after the last day between which the message goes, the second one left out. */
const FROM_HOUR = 9;
const TO_HOUR = 12;

interface EndedEvent {
  id: string;
  name: string;
  slug: string;
  status: string;
  event_kind: string;
  end_date: string;
  timezone: string | null;
}

/** Is it the morning after this Event's last day, on its own clock? `end_date` is a DATE NOT NULL (0223). */
function isTheMorningAfter({ end_date }: EndedEvent, zone: string, now: Date): boolean {
  const morning = addDays(end_date, 1)!;
  const at = (hour: number) => Date.parse(dayStartUtcIso(morning, zone, hour)!);
  return now.getTime() >= at(FROM_HOUR) && now.getTime() < at(TO_HOUR);
}

@Processor(RECAP_READY_QUEUE)
@Injectable()
export class RecapReadyWorker extends SentryReportingWorkerHost implements OnModuleInit {
  private readonly logger = new Logger(RecapReadyWorker.name);

  constructor(
    @InjectQueue(RECAP_READY_QUEUE) private readonly queue: Queue,
    private readonly supabase: SupabaseService,
    private readonly recaps: RecapPartsService,
    private readonly notifications: NotificationSchedulerService,
  ) {
    super();
  }

  async onModuleInit(): Promise<void> {
    // Upserted by scheduler id: safe on every boot of either container.
    await this.queue.upsertJobScheduler('recap-ready-hourly', utcCron('5 * * * *'), {
      name: RECAP_READY_SWEEP,
      data: {},
    });
    this.logger.log('Recap messages scheduled (hourly, :05 UTC)');
  }

  async process(_job: Job): Promise<void> {
    await this.sweep();
  }

  /**
   * Ask for the notice of everybody whose recap is due now; answers how many were asked for, those the queue
   * holds already included. One Event or one person that fails is logged and the others are served, then the
   * job fails. Public for tests.
   */
  async sweep(now = new Date()): Promise<number> {
    let asked = 0;
    const failures: string[] = [];
    const attempt = async (failed: string, run: () => Promise<void>) => {
      try {
        await run();
      } catch (cause) {
        // Never the cause itself: a queue's error names its job, whose id holds the account.
        const reason = logReason(cause);
        this.logger.error(`${failed}: ${reason}`);
        failures.push(reason);
      }
    };
    for (const event of await this.dueEvents(now)) {
      const recap = `The recap of Event ${event.id}`;
      const before = asked;
      await attempt(`${recap}: nobody was told`, async () => {
        for (const notice of await this.noticesOf(event, now)) {
          await attempt(`${recap}: one person was not told`, async () => {
            await this.notifications.sendImmediate(notice, { retryFailed: true });
            asked += 1;
          });
        }
      });
      if (asked > before) this.logger.log(`${recap}: ${asked - before} notices asked for`);
    }
    if (failures.length > 0) {
      throw new OwnWordsError(
        `The recap notices: ${failures.length} failed, the first with "${failures[0]}"`,
      );
    }
    return asked;
  }

  /**
   * The standard, public Events whose morning after it is now. PostgREST cannot read an Event's own clock, so the
   * read takes the days that can be "yesterday" somewhere on Earth, with one to spare.
   */
  private async dueEvents(now: Date): Promise<EndedEvent[]> {
    const today = now.toISOString().slice(0, 10);
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, name, slug, status, event_kind, end_date, timezone')
      .eq('event_kind', 'standard')
      .gte('end_date', addDays(today, -2)!)
      .lte('end_date', today);
    if (error) throw databaseFailed('the read of events', error);
    return ((data ?? []) as EndedEvent[]).filter((event) => {
      const { zone, unknownZone } = eventZone(event.timezone);
      if (!isPublicEvent(event) || !isTheMorningAfter(event, zone, now)) return false;
      if (unknownZone) this.logger.warn(unknownZoneWarning(event.id, event.timezone));
      return true;
    });
  }

  /** One notice for each account that has a recap of this Event to open, but nobody disqualified there (1925). */
  private async noticesOf(
    { id, name, slug }: EndedEvent,
    now: Date,
  ): Promise<ScheduledNotificationJob[]> {
    const people = await this.recaps.peopleOfEvent(id);
    const parts = await this.recaps.partsOf(people, now);
    const told = people.flatMap((person) => {
      const part = parts.get(partKey(person));
      return isReady(part) && !part?.disqualified ? [person.userId] : [];
    });
    const emails = await accountEmailsOrFault(this.supabase, told);
    return told.map((userId) => ({
      kind: 'recap_ready',
      entityId: id,
      userId,
      ...recapReady(name),
      url: `/me/events/${slug}/recap`,
      email: emails.get(userId) ?? null,
      preference: 'recap_ready',
    }));
  }
}
