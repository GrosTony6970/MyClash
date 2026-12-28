import { boundedCall } from '../../common/bounded-call';
import { reportDatabaseFault } from '../../common/database-failed';
import { eventOpenWindow } from '../../common/event-open-window';
import { isOver } from '../../common/live-status';
import { logReason } from '../../common/log-reason';
import { isReady, type RecapPart } from '../recap/recap-parts';
import type { RecapPartsService } from '../recap/recap-parts.service';
import type { MyEvent } from './me-events.service';

/**
 * The list waits this long for the recap's part of it, and no longer. Long on purpose: at 3 seconds a server that is
 * slow under a crowd was taken for a read that hangs, and people lost their tab for a moment.
 */
const RECAP_WAIT_MS = 10_000;

/**
 * "Is her recap there?" for each listed Event (ruling 1907), for the Recap tab and the banner. Only an Event
 * whose first day has come is asked: before it, nobody did anything.
 *
 * The sidebar and each page of the personal space read this list, so a recap that cannot be read never fails
 * it: the fault is reported and no Event has a recap this time. A missing tab is better than an empty space.
 * One that hangs is the same after ten seconds; its late answer still fills the memory of `partsOfUser`.
 */
export async function withRecapReady<E extends MyEvent>(
  parts: RecapPartsService,
  events: E[],
  userId: string,
  now: Date,
): Promise<(E & { recapReady: boolean })[]> {
  const begun = events.filter(({ event }) => {
    const window = eventOpenWindow({
      start_date: event.startDate,
      end_date: event.endDate,
      timezone: event.timezone,
    });
    return window !== null && window.opensAt <= now;
  });
  const asked = begun.map(({ event }) => ({
    id: event.id,
    ended: isOver(event.status),
  }));
  let read = new Map<string, RecapPart>();
  try {
    read = await boundedCall(
      () => parts.partsOfUser(userId, asked, now),
      RECAP_WAIT_MS,
      (ms) => `no answer in ${ms} ms`,
    );
  } catch (error) {
    reportDatabaseFault(`whether a recap is ready (${logReason(error)})`, {}, 'me/events');
  }
  return events.map((entry) => ({ ...entry, recapReady: isReady(read.get(entry.event.id)) }));
}
