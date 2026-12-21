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

/** A duty's new start, as its message says it. */
export interface DutyWhen {
  when: PerLanguage;
  /** `when` holds the day. */
  withDay: boolean;
}

/**
 * The hour alone when the duty starts on the day of every one of `seen` (where it was, and now, as the
 * message is read); with its day otherwise: "16:00" is read as today's.
 */
export function dutyWhen(
  startsAt: string,
  timezone: string | null | undefined,
  seen: ReadonlyArray<string | null>,
): DutyWhen {
  const { zone } = eventZone(timezone);
  const day = zonedDay(startsAt, zone);
  const withDay = seen.some((at) => at !== null && zonedDay(at, zone) !== day);
  const say = (language: 'fr' | 'en') =>
    formatDateTime(startsAt, language, withDay ? WHEN : HOUR, zone);
  return { when: { fr: say('fr'), en: say('en') }, withDay };
}

/** Null when the session has no start. */
export function sessionWhen(
  startsAt: string | null | undefined,
  timezone: string | null | undefined,
): PerLanguage | null {
  if (!startsAt) return null;
  const { zone } = eventZone(timezone);
  return {
    fr: formatDateTime(startsAt, 'fr', WHEN, zone),
    en: formatDateTime(startsAt, 'en', WHEN, zone),
  };
}
