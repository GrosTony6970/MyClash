/**
 * piste-queue.ts — where a bout stands in the queue of its piste (rulings 1701 to 1708). Pure: the bouts
 * of one piste on one day in (`read-piste-queue.ts`), the answer out. The ONE owner of "late".
 *
 * Alice's bout is planned at 11:00 on Piste 2. At 10:50 the bout of 10:30 is still being fought and the one
 * of 10:45 waits: two bouts before hers should have started and are not over. One of them is being fought, so
 * the other is overdue: the piste is late. Bouts planned at 10:52 and 10:56 do not count: a reader who asked
 * to be told 30 minutes ahead has many bouts before hers, on a piste that is on time.
 *
 * A bout the table skipped (Tom is with the medic), or left paused, stops counting once two later bouts have
 * started (ruling 1708). One later bout is not enough: the two may only have changed places. `started_at`
 * says so, because the clock's Start alone writes it: the bouts of a Fighter who goes out are over hours
 * before their time, and they overtake nobody.
 */
import { isLiveStatus } from '@myclash/types';
import { isPastMidnight } from '../common/piste-day';
import { wasAttended } from '../modules/matches/attended-bout';
import { endedByForfeitRecord } from '../modules/matches/forfeit-end-reason';
import { hasBeenFought } from '../modules/matches/fought-match';
import { compareLiceMatchOrder } from '../modules/staff/lice-matches';

/** A bout as the queue reads it. */
export interface PisteBout {
  id: string;
  status: string;
  scheduled_at: string | null;
  started_at: string | null;
  match_number_label: string | null;
}

/** How a bout ended, for `atHand` and `nextUp`. */
interface Ended {
  ended_at: string | null;
  end_reason: string | null;
}

/**
 * How long after its planned start a bout counts as late. With bouts of 5 minutes and an alert 10 minutes
 * ahead, the alert fires at the exact start of another bout: without this, a piste on time reads as late.
 */
export const PISTE_GRACE_MS = 3 * 60_000;

/**
 * More than this between the planned starts of two neighbours is a planned break: lunch (ruling 1705). A bout
 * that moves by more than this is another appointment (ruling 1707).
 */
export const PISTE_BREAK_MS = 30 * 60_000;

/** How many later bouts must have started before one that has not ended stops counting (ruling 1708). */
const OVERTAKEN_BY = 2;

/** Still to be fought. */
export const boutWaits = ({ status }: Pick<PisteBout, 'status'>): boolean =>
  status !== 'voided' && !hasBeenFought(status, null);

/** The bouts in the order of the piste's day. */
export const inPisteOrder = <B extends PisteBout>(bouts: readonly B[]): B[] =>
  [...bouts].sort((a, b) =>
    compareLiceMatchOrder(
      a as unknown as Record<string, unknown>,
      b as unknown as Record<string, unknown>,
    ),
  );

/** The bout at `place` was skipped, or left paused: two bouts after it in the queue have started (ruling 1708). */
const overtaken = (queue: readonly PisteBout[], place: number): boolean =>
  queue.slice(place + 1).filter((later) => later.started_at !== null).length >= OVERTAKEN_BY;

/** Is the bout at `place` waited for: to be fought or in play, and not overtaken? */
const stillToCome = (queue: readonly PisteBout[], place: number): boolean => {
  const bout = queue[place]!;
  return (boutWaits(bout) || isLiveStatus(bout.status)) && !overtaken(queue, place);
};

/** The bouts before this one that are waited for; none when it is not in the queue. */
export function boutsBefore<B extends PisteBout>(queue: readonly B[], boutId: string): B[] {
  const hers = queue.findIndex((bout) => bout.id === boutId);
  return queue.filter((_, place) => place < hers && stillToCome(queue, place));
}

/** How many bouts come before this one when its piste is late; 0 when it is not. */
export function lateBy(queue: readonly PisteBout[], boutId: string, now: Date): number {
  const before = boutsBefore(queue, boutId);
  const passed = before.filter(
    ({ scheduled_at }) =>
      scheduled_at !== null && Date.parse(scheduled_at) + PISTE_GRACE_MS <= now.getTime(),
  );
  return passed.length >= 2 ? before.length : 0;
}

/** The place of the first bout that waits, one that was skipped apart; -1 when none does. */
const firstToWait = (queue: readonly PisteBout[]): number =>
  queue.findIndex((bout, place) => boutWaits(bout) && !overtaken(queue, place));

/** The first bout of the queue that waits, one that was skipped apart; null when none does. */
export const firstWaiting = <B extends PisteBout>(queue: readonly B[]): B | null =>
  queue[firstToWait(queue)] ?? null;

/** The bouts being fought on the piste now. */
export const inPlay = <B extends PisteBout>(queue: readonly B[]): B[] =>
  queue.filter((bout, place) => isLiveStatus(bout.status) && !overtaken(queue, place));

/** The next bout of a piste. `held`: only who was promised the message is told (`next-told.ts`). */
export interface NextUp<B> {
  bout: B;
  held: boolean;
}

/** No bout lasts longer than this, its breaks and halts included. */
const LONGEST_BOUT_MS = 60 * 60_000;

/**
 * Were people here in the last half hour? A Start says so. An End says so for a bout that was on until then,
 * and `ended_at` alone does not tell: whoever closes at 00:31 a bout forgotten since 18:01, by a forfeit or by
 * its clock, or opens and ends again one that was over, stamps it 00:31.
 */
const justFoughtOn = (queue: readonly (PisteBout & Ended)[], now: Date): boolean =>
  queue.some((bout) => {
    if (bout.started_at === null) return false;
    const since = (at: string) => now.getTime() - Date.parse(at);
    if (since(bout.started_at) <= PISTE_BREAK_MS) return true;
    if (!bout.ended_at || endedByForfeitRecord(bout)) return false;
    return since(bout.started_at) <= LONGEST_BOUT_MS && since(bout.ended_at) <= PISTE_BREAK_MS;
  });

/**
 * The first bout of the queue that waits. Null when none does, or when the piste has not begun its day: no
 * bout before that one was started, and the first planned start of the day has not come. A bout that is
 * over is not enough: a Fighter marked absent at 08:00 forfeits her bouts at once, and nobody is called at
 * 08:00 for the bout of 09:00.
 *
 * It is held after a planned break, and when nobody is on the piste and its time is far: at 12:30 a Fighter
 * goes out and forfeits the bout of 14:00, and the one of 14:08 is not called to an empty piste.
 *
 * Null too once the evening is over: past midnight, no bout was fought here in the last half hour, and this one
 * is not due about now. At 00:30 the organiser moves a bout of 18:20 that was never fought to the next day: the
 * Fighters of 18:10, never fought either, are asleep. `zone`: the Event's.
 */
export function nextUp<B extends PisteBout & Ended>(
  queue: readonly B[],
  now: Date,
  zone: string,
): NextUp<B> | null {
  const place = firstToWait(queue);
  const bout = queue[place];
  if (!bout) return null;
  // Every bout of the queue has a planned start: it is read by its day.
  const startOf = ({ scheduled_at }: PisteBout) => Date.parse(scheduled_at!);
  const before = queue[place - 1];
  const begun =
    queue.slice(0, place).some(({ started_at }) => started_at !== null) ||
    startOf(queue[0]!) <= now.getTime();
  if (!begun) return null;
  const dueNow = Math.abs(startOf(bout) - now.getTime()) <= PISTE_BREAK_MS;
  const inTheNight = isPastMidnight(now.toISOString(), zone);
  if (inTheNight && !dueNow && !justFoughtOn(queue, now)) return null;
  const afterBreak = before !== undefined && startOf(bout) - startOf(before) > PISTE_BREAK_MS;
  const farOff = inPlay(queue).length === 0 && startOf(bout) - now.getTime() > PISTE_BREAK_MS;
  return { bout, held: afterBreak || farOff };
}

/**
 * The bouts whose referees are at the piste now (ruling 1709): the ones being fought; between two bouts, the last
 * one somebody came to before the next (`wasAttended`), when it ended less than a break ago and no planned break
 * comes between them. A bout forfeited from afar is looked past: nobody was there for it.
 */
export function atHand<B extends PisteBout & Ended>(queue: readonly B[], now: Date): B[] {
  const playing = inPlay(queue);
  if (playing.length > 0) return playing;
  const place = firstToWait(queue);
  const next = queue[place];
  const attended = queue.slice(0, Math.max(place, 0)).filter((bout) =>
    wasAttended({
      status: bout.status,
      scheduledAt: bout.scheduled_at,
      startedAt: bout.started_at,
      endedAt: bout.ended_at,
      endReason: bout.end_reason,
    }),
  );
  const last = attended.at(-1);
  if (!next || !last?.ended_at) return [];
  const planned = Date.parse(next.scheduled_at!) - Date.parse(last.scheduled_at!);
  const since = now.getTime() - Date.parse(last.ended_at);
  return planned > PISTE_BREAK_MS || since > PISTE_BREAK_MS ? [] : [last];
}
