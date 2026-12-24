/**
 * attended-bout.ts — did somebody come to this bout? The ONE owner of that question. `hasBeenFought` is not it:
 * a Fighter marked absent at 08:00 forfeits the bout of 11:00 at once. It is `completed`, and its referee is
 * still at home.
 *
 * A bout that was started was attended, and so was one whose result was typed by hand (a piste run on paper has
 * no Start). A forfeit with no Start says it by its time: the table that waits for a Fighter who does not come
 * enters it around the bout's own time, and an absence is entered long before.
 *
 * Named, not closed: an absence entered in the half hour before the bout reads as attended, and a no-show
 * entered at the table of a piste that runs more than half an hour early does not.
 */
import { isLiveStatus } from '@myclash/types';

/** How long before its planned start a forfeit is still entered at the table. */
const AT_THE_TABLE_MS = 30 * 60_000;

/** The end reasons a forfeit writes (`forfeitEndReason`). */
const FORFEITED: ReadonlySet<string> = new Set(['forfeit', 'black_card']);

export interface AttendedBout {
  status: string;
  scheduledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
}

export function wasAttended(bout: AttendedBout): boolean {
  if (isLiveStatus(bout.status)) return true;
  if (bout.status !== 'completed') return false;
  if (bout.startedAt || !FORFEITED.has(bout.endReason ?? '')) return true;
  if (!bout.endedAt || !bout.scheduledAt) return false;
  return Date.parse(bout.endedAt) >= Date.parse(bout.scheduledAt) - AT_THE_TABLE_MS;
}
