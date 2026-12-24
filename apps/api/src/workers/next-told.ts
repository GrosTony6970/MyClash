/**
 * next-told.ts — is this reader told "You are next"? (rulings 1702, 1705 to 1707). Pure: what the queue holds
 * for one bout and one reader in, the answer out. The step that queues the message asks it, and so does the
 * worker when the message, or the planned alert, comes to fire.
 *
 * Two memories, each a job kept for a day once it fired:
 * - the planned alert: at 10:50 Alice read "your match starts soon", or that her piste is late (`told`);
 * - "You are next" itself, with the piste and the start it was sent for (`toldNext`).
 */
import { ALERT_SENT, type HeldAlert } from './duty-alert-rings';
import { PISTE_BREAK_MS, PISTE_GRACE_MS } from './piste-queue';

/** What a planned alert said in place of its own words (`told`): the piste is late. */
export const TOLD_LATE = 'late';
/** It said nothing: "You are next" had told its reader already. */
export const TOLD_NEXT = 'next';

/** "You are next" is not sent within this of "starts soon", for the same start. */
const TOGETHER_MS = 60_000;

/** The piste and the start of the bout when its reader was told that it is next. */
export interface NextTold {
  liceId: string;
  startsAt: string;
}

type Fired = Pick<HeldAlert, 'finishedOn' | 'returnvalue'>;
/** The planned alert, as the queue holds it. */
export interface HeldPlanned extends Fired {
  data?: { startsAt?: string | null; told?: string };
}
/** "You are next", as the queue holds it. */
export interface HeldNext extends Fired {
  data?: { toldNext?: NextTold; about?: { fighter?: string } };
}

/**
 * Does a "You are next" that was sent still hold for the bout where it is now? (ruling 1707). Told at 10:05,
 * and the bout goes to 15:00 or to Piste 4: no, its reader starts again. Told at 11:38 for a bout planned at
 * 11:00, and the organiser then moves the plan of the late piste by 40 minutes: yes. One that was dropped, or
 * that failed, told nobody. `fighter`: whom a follower's message is about; when another Fighter took her place
 * and he follows her too, he has been told nothing of her.
 */
export function nextStands(
  held: HeldNext | null | undefined,
  now: NextTold & { fighter?: string | undefined },
): boolean {
  const told = held?.data?.toldNext;
  if (held?.returnvalue !== ALERT_SENT || !told || told.liceId !== now.liceId) return false;
  if (held.data?.about?.fighter !== now.fighter) return false;
  const expected = Math.max(Date.parse(told.startsAt), held.finishedOn ?? 0);
  return Date.parse(now.startsAt) <= expected + PISTE_BREAK_MS;
}

/**
 * What came of the planned alert for this very start. `missed`: its minute came and rang for nobody (the bout
 * was over then, or in play by mistake, and waits again now; or no phone could be reached). Null: its minute
 * has not come, or it was set for another start.
 */
function plannedSaid(
  planned: HeldPlanned | null | undefined,
  startsAt: string,
): 'late' | 'soon' | 'next' | 'missed' | null {
  if (!planned?.finishedOn || !planned.data?.startsAt) return null;
  if (Date.parse(planned.data.startsAt) !== Date.parse(startsAt)) return null;
  if (planned.returnvalue !== ALERT_SENT) return 'missed';
  if (planned.data.told === TOLD_LATE) return 'late';
  return planned.data.told === TOLD_NEXT ? 'next' : 'soon';
}

/**
 * Is the reader told that the bout is next, given what the planned alert said?
 * - It said that the piste is late, and promised this message: yes, after a break too (ruling 1706).
 * - It was to ring and did not: yes, after a break too. No other alert will come.
 * - The message is held (`nextUp`: the lunch break): no, the planned alert will tell, or has told.
 * - It said "starts soon": not while the plan holds, nor within a minute of that ring.
 */
export function tellsNext(
  planned: HeldPlanned | null | undefined,
  { held, startsAt, now }: { held: boolean; startsAt: string; now: Date },
): boolean {
  const said = plannedSaid(planned, startsAt);
  if (said === 'late' || said === 'missed') return true;
  if (held) return false;
  if (said !== 'soon') return true;
  const planHolds = now.getTime() <= Date.parse(startsAt) + PISTE_GRACE_MS;
  return !planHolds && now.getTime() - (planned?.finishedOn ?? 0) >= TOGETHER_MS;
}
