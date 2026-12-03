import type { OutboxEntry } from './db';

/**
 * The bout clock's time a queued hit, card or protest carries, as it is sent: never below 0:00
 * (ruling 1293). A Pause inside the Start's round trip folds the server's time of the Start with
 * the tablet's time of the Pause, a few ms below 0; the server refuses a time below 0, and the hit
 * was held with its bout behind it. The one owner of the rule: every POST of a clock time reads
 * it, so a row queued before it goes as 0:00 too. No upper bound: overtime is kept. Null: no clock.
 *
 * A leaf with no network import: the send (`sync.ts`) and the tablet's own lines
 * (`pending-events.ts`) both read it.
 */
export function clockOnWire(entry: Pick<OutboxEntry, 'clockTimeMs'>): number | null {
  return entry.clockTimeMs == null ? null : Math.max(0, entry.clockTimeMs);
}
