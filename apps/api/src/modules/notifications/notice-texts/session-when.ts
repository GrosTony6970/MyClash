/**
 * When a Workshop session or a moved referee duty starts, as a notice says it: on the Event's clock, each
 * language its own way. The ONE wording of a session's time in the moved, cancelled and promoted notices.
 */
import { formatDateTime, zonedDay } from '@myclash/time';
import { eventZone } from '../../../common/event-clock';
import type { PerLanguage } from './notice-texts';

const WHEN: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
};

const HOUR: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' };

/** The zone's offset after the time: "01:50 GMT-5", "01:50 UTC−5". */
const WITH_OFFSET: Intl.DateTimeFormatOptions = { timeZoneName: 'shortOffset' };

/**
 * Another of `others` that the Event's clock reads as `startsAt`, day and minute, though it is another
 * instant: the clocks changed between them (controller ruling K7). In New York on 1 November, 01:50 of
 * summer time moves an hour later, to 01:50 of winter time: "now starts at 01:50" would say nothing.
 */
function sameOnTheClock(startsAt: string, others: ReadonlyArray<string | null>, zone: string) {
  const reads = (at: string) => formatDateTime(at, 'en', WHEN, zone);
  return others.some(
    (at) => at !== null && Date.parse(at) !== Date.parse(startsAt) && reads(at) === reads(startsAt),
  );
}

/** `startsAt` in both languages, with the zone's offset when `others` holds the same reading. */
function bothLanguages(
  startsAt: string,
  zone: string,
  options: Intl.DateTimeFormatOptions,
  others: ReadonlyArray<string | null>,
): PerLanguage {
  const said = sameOnTheClock(startsAt, others, zone) ? { ...options, ...WITH_OFFSET } : options;
  return {
    fr: formatDateTime(startsAt, 'fr', said, zone),
    en: formatDateTime(startsAt, 'en', said, zone),
  };
}

/** A duty's new start, as its message says it. */
export interface DutyWhen {
  when: PerLanguage;
  /** `when` holds the day. */
  withDay: boolean;
}

/**
 * The hour alone when the duty starts on the day where it `was` and on the day it is `now`, as the message is
 * read; with its day otherwise: "16:00" is read as today's. With the zone's offset when where it was reads the
 * same on the clock (`sameOnTheClock`).
 */
export function dutyWhen(
  startsAt: string,
  timezone: string | null | undefined,
  { was, now }: { was: string | null; now: string },
): DutyWhen {
  const { zone } = eventZone(timezone);
  const day = zonedDay(startsAt, zone);
  const withDay = [was, now].some((at) => at !== null && zonedDay(at, zone) !== day);
  return { when: bothLanguages(startsAt, zone, withDay ? WHEN : HOUR, [was]), withDay };
}

/**
 * Null when the session has no start. `before`: where a moved session was; the offset is said when it reads
 * the same on the clock.
 */
export function sessionWhen(
  startsAt: string | null | undefined,
  timezone: string | null | undefined,
  before: string | null = null,
): PerLanguage | null {
  if (!startsAt) return null;
  return bothLanguages(startsAt, eventZone(timezone).zone, WHEN, [before]);
}
