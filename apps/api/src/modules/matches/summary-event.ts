import { isOver } from '../../common/live-status';

/** What a bout's summary says of its Event (`match-summaries.ts`). */
export function summaryEventOf(event: Record<string, unknown> | undefined) {
  return {
    // For the picture of a finished bout: it leaves MyClash, and says where it was fought.
    eventName: (event?.['name'] as string | null | undefined) ?? '',
    // The venue's wall clock, for the public match view's times.
    eventTimezone: (event?.['timezone'] as string | null | undefined) ?? 'Europe/Paris',
    // The Event's results are frozen: the pad's protest button goes off (the server refuses too).
    eventOver: isOver(event?.['status']),
  };
}
