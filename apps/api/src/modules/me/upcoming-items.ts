/**
 * upcoming-items.ts: what is still to come for a person at one Event, for "Next up" and for the
 * assistant's `my_upcoming`. Pure: the schedule and the time in, the items out.
 */
import { zonedDay } from '@myclash/time';
import { isLiveStatus } from '@myclash/types';
import { eventZone } from '../../common/event-clock';
import type {
  PersonSchedule,
  RefereeSlot,
  ScheduleMatch,
} from '../persons/public-schedule.service';
import type { MyEventInfo, UpcomingItem } from './me-events.service';

/** The Event of an item, as "Next up" names it. */
type EventPart = Pick<UpcomingItem, 'eventId' | 'eventSlug' | 'eventName' | 'eventTimezone'>;

/**
 * Anna fought in March and fights again today. A bout is still to come when it waits or is being
 * fought, and its day is not over: a late one stays, one never fought in March does not. A duty is
 * until its planned end, or until its day is over when the end is not known or a bout of it is still
 * to come (`late`, `late-duties.ts`). It starts with the first bout it covers: a whole Pool's duty has
 * no bout of its own.
 */
export function upcomingItems(
  info: MyEventInfo,
  schedule: PersonSchedule,
  now: Date,
  late: ReadonlySet<string>,
): UpcomingItem[] {
  const { zone } = eventZone(info.timezone);
  const today = zonedDay(now.toISOString(), zone)!;
  const dayNotOver = (iso: string) => (zonedDay(iso, zone) ?? '') >= today;
  const isOver = (s: RefereeSlot, start: string) =>
    s.endsAt && !late.has(s.id) ? Date.parse(s.endsAt) <= now.getTime() : !dayNotOver(start);
  const event: EventPart = {
    eventId: info.id,
    eventSlug: info.slug,
    eventName: info.name,
    eventTimezone: info.timezone,
  };
  return [
    ...schedule.matches.flatMap((m) => {
      const toFight = m.status === 'scheduled' || isLiveStatus(m.status);
      if (!m.scheduledAt || !toFight || !dayNotOver(m.scheduledAt)) return [];
      return [fightItem(event, m, m.scheduledAt)];
    }),
    ...schedule.refereeSlots.flatMap((s) => {
      const start = s.scheduledAt ?? s.startsAt;
      return !start || isOver(s, start) ? [] : [dutyItem(event, s, start)];
    }),
  ];
}

const fightItem = (event: EventPart, m: ScheduleMatch, scheduledAt: string): UpcomingItem => ({
  ...event,
  kind: 'fight',
  scheduledAt,
  matchId: m.id,
  roundCode: m.roundCode,
  tournamentName: m.tournamentName,
  poolName: m.poolName,
  liceName: m.liceName,
  opponentName: m.opponentName,
  teamName: m.teamName,
  isRed: m.isRed,
  role: null,
});

const dutyItem = (event: EventPart, s: RefereeSlot, scheduledAt: string): UpcomingItem => ({
  ...event,
  kind: 'referee',
  scheduledAt,
  matchId: s.matchId,
  roundCode: s.roundCode,
  tournamentName: s.tournamentName,
  poolName: s.poolName,
  liceName: s.liceName,
  opponentName: null,
  teamName: null,
  isRed: null,
  role: s.role,
});
