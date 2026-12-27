import { reportDatabaseFault } from '../../common/database-failed';
import { eventOpenWindow } from '../../common/event-open-window';
import { logReason } from '../../common/log-reason';
import { isReady, type RecapPart } from '../recap/recap-parts';
import type { RecapPartsService } from '../recap/recap-parts.service';
import type { MyEvent } from './me-events.service';

const ENDED_STATUSES = ['completed', 'archived'];

/**
 * "Is her recap there?" for each listed Event (ruling 1907), for the Recap tab and the banner. Only an Event
 * whose first day has come is asked: before it, nobody did anything.
 *
 * The sidebar and each page of the personal space read this list, so a recap that cannot be read never fails
 * it: the fault is reported and no Event has a recap this time. A missing tab is better than an empty space.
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
    ended: ENDED_STATUSES.includes(event.status),
  }));
  let read = new Map<string, RecapPart>();
  try {
    read = await parts.partsOfUser(userId, asked, now);
  } catch (error) {
    reportDatabaseFault(`whether a recap is ready (${logReason(error)})`, {}, 'me/events');
  }
  return events.map((entry) => ({ ...entry, recapReady: isReady(read.get(entry.event.id)) }));
}
