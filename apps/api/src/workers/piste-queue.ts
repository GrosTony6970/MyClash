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

/**
 * How long after its planned start a bout counts as late. With bouts of 5 minutes and an alert 10 minutes
 * ahead, the alert fires at the exact start of another bout: without this, a piste on time reads as late.
 */
export const PISTE_GRACE_MS = 3 * 60_000;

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
