/**
 * piste-next.ts — which bout is on a piste, and which one comes next, for the screens of the hall: the live
 * board (`live-state.service.ts`), the piste TV and the TV of one bout (`staff.service.ts`). The order of a
 * piste's day, and which bout was skipped, are `piste-queue.ts`'s.
 *
 * The day is part of the answer: Saturday's last bout was never fought, and it must not come before the
 * bout of Sunday that waits.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, dayStartUtcIso, hhmmToMinutes, utcToZonedParts } from '@myclash/time';
import { isLiveStatus } from '@myclash/types';
import { databaseFailed } from '../../common/database-failed';
import { EVENT_CLOSING_HOUR } from '../../common/event-open-window';
import { firstWaiting, inPisteOrder, inPlay, type PisteBout } from '../../workers/piste-queue';

type Row = Record<string, unknown>;
type StartedBout = PisteBout & { lice_id: string };

/** The day a screen reads its piste on, in the Event's zone, and the moment it does. */
export interface PisteDay {
  day: string;
  zone: string;
  nowIso: string;
}

/**
 * The day a piste is on at this moment: until the closing hour of ruling 154, the evening before's. The one
 * edge of a day here, for now and for a planned time: a bout planned at 00:05 follows the final of 23:50.
 */
export function pisteDayAt(iso: string, zone: string): string {
  // The moment comes from a Date or a stored instant, and `zone` from eventZone: both always read.
  const { day, hhmm } = utcToZonedParts(iso, zone)!;
  return hhmmToMinutes(hhmm) < EVENT_CLOSING_HOUR * 60 ? addDays(day, -1)! : day;
}

/**
 * When a bout was last fought, or null before its start. A final halted on Saturday evening and resumed on
 * Sunday keeps Saturday's `started_at`: while it is on, the last write of its row says when (0181 stamps
 * each one, a Resume and a Halt too), and its end once it is over.
 */
function foughtAt(bout: Row): string | null {
  const { status, started_at: started, updated_at: touched, ended_at: ended } = bout;
  const last = isLiveStatus(status as string) ? touched : started && ended;
  return ((last || started) as string | null | undefined) ?? null;
}

/** The day of one bout: the one it is fought on, whatever the plan said; else the planned one, else now's. */
export function dayOfBout(bout: Row, zone: string, nowIso: string): PisteDay {
  const planned = bout['scheduled_at'] as string | null;
  return { day: pisteDayAt(foughtAt(bout) ?? planned ?? nowIso, zone), zone, nowIso };
}

const isOn = ({ day, zone }: PisteDay, at: unknown): boolean =>
  typeof at === 'string' && pisteDayAt(at, zone) === day;
const plannedOn = (today: PisteDay, bout: Row): boolean => isOn(today, bout['scheduled_at']);
/** A bout of another day's plan that is fought today: it is on the piste, whatever it comes after. */
const carriedInto = (today: PisteDay, bout: Row): boolean =>
  isLiveStatus(bout['status'] as string) && !plannedOn(today, bout) && isOn(today, foughtAt(bout));

/** A bout still to be fought in a Tournament its organiser completed: it will not be. */
function isClosed(m: Row): boolean {
  const phase = m['phases'] as { tournaments?: { status?: string } } | null;
  return phase?.tournaments?.status === 'completed';
}

/**
 * The next bout of a piste. Alice's bout is planned at 10:45, and at 10:46 it has not started: it is
 * still the next one, not the one of 10:52. The piste queue has that rule (`firstWaiting`), and leaves
 * apart a bout that was skipped. When it names none: a skipped bout of the day, then the first of a
 * later day, then one with no time, then one left from an earlier day.
 */
function nextOnPiste<B extends Row>(
  bouts: readonly B[],
  startedToday: readonly PisteBout[],
  today: PisteDay,
): B | null {
  const open = inPisteOrder(
    bouts.filter((m) => m['status'] !== 'scheduled' || !isClosed(m)) as unknown as PisteBout[],
  ) as unknown as B[];
  const waiting = open.filter((m) => m['status'] === 'scheduled');
  const ofToday = open.filter((m) => plannedOn(today, m)) as unknown as PisteBout[];
  const next = firstWaiting(inPisteOrder([...ofToday, ...startedToday]));
  return (
    waiting.find((m) => m['id'] === next?.id) ??
    waiting.find((m) => plannedOn(today, m)) ??
    waiting.find((m) => !m['scheduled_at'] || (m['scheduled_at'] as string) >= today.nowIso) ??
    waiting[0] ??
    null
  );
}

/** The bout being fought on the piste that day, else one halted and not left behind (ruling 1708). */
function playingOnPiste<B extends Row>(
  bouts: readonly B[],
  startedToday: readonly PisteBout[],
  today: PisteDay,
): B | null {
  const ofToday = bouts.filter((m) => plannedOn(today, m));
  const playing = inPlay(inPisteOrder([...(ofToday as unknown as PisteBout[]), ...startedToday]));
  const on =
    playing.find((m) => m.status === 'running') ??
    bouts.find((m) => carriedInto(today, m)) ??
    playing[0];
  return bouts.find((m) => m['id'] === on?.['id']) ?? null;
}

/** How many bouts of the queue a piste's screen is sent. */
const QUEUE_LENGTH = 5;

/**
 * The bout on a piste now, and those after it by turn. The one being fought today; else the one of today
 * that waits; else, with nothing left today, one still marked as fought from another day, then the next.
 */
export function pisteBoard<B extends Row>(
  bouts: readonly B[],
  startedToday: readonly PisteBout[],
  today: PisteDay,
): { current: B | null; queue: B[] } {
  const ofToday = bouts.filter((m) => plannedOn(today, m));
  const current =
    playingOnPiste(bouts, startedToday, today) ??
    nextOnPiste(ofToday, startedToday, today) ??
    bouts.find((m) => isLiveStatus(m['status'] as string)) ??
    nextOnPiste(bouts, startedToday, today);
  const queue: B[] = [];
  // The one being fought stays in: it is never next, and it says which bout it went before.
  let rest = bouts.filter((m) => m !== current || isLiveStatus(m['status'] as string));
  while (queue.length < QUEUE_LENGTH) {
    const next = nextOnPiste(rest, startedToday, today);
    if (!next) break;
    queue.push(next);
    rest = rest.filter((m) => m !== next);
  }
  return { current, queue };
}

/**
 * The bout after `shown`, on its own day: one being fought on the piste, else the next one. A bout with no
 * time is of any day. Null when the day has no other: a screen never goes to another day by itself.
 */
export function nextAfter<B extends Row>(
  shown: Row,
  bouts: readonly B[],
  startedToday: readonly PisteBout[],
  today: PisteDay,
): B | null {
  const others = bouts.filter((m) => m['id'] !== shown['id']);
  // The shown one counts among those started, for the bouts it went before.
  const started = isLiveStatus(shown['status'] as string)
    ? [...startedToday, shown as unknown as PisteBout]
    : startedToday;
  const ofDay = others.filter((m) => plannedOn(today, m) || !m['scheduled_at']);
  return playingOnPiste(others, started, today) ?? nextOnPiste(ofDay, started, today);
}

/**
 * The bouts of these pistes started that day and over. They only say which waiting bout was skipped
 * (`piste-queue.ts`), so no name is read and none is answered. One planned on an
 * earlier day and fought on this one is left out: it stands before the whole day, so it overtakes nobody.
 */
export async function readStartedAndOver(
  db: Pick<SupabaseClient, 'from'>,
  liceIds: readonly string[],
  { day, zone }: Pick<PisteDay, 'day' | 'zone'>,
): Promise<StartedBout[]> {
  if (liceIds.length === 0) return [];
  const { data, error } = await db
    .from('matches')
    .select('id,lice_id,status,scheduled_at,started_at,match_number_label')
    .in('lice_id', liceIds)
    .eq('status', 'completed')
    .not('started_at', 'is', null)
    .gte('scheduled_at', dayStartUtcIso(day, zone, EVENT_CLOSING_HOUR)!)
    .lt('scheduled_at', dayStartUtcIso(addDays(day, 1)!, zone, EVENT_CLOSING_HOUR)!);
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []) as StartedBout[];
}
