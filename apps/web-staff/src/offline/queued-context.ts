/**
 * What a row about to join the queue reads of the rows queued before it, inside
 * the transaction that adds it (`enqueue`): the screen may not have drawn them yet.
 */
import { onPisteOf, type SlotStamp } from '@myclash/types/lineups';
import { db, kindOf, type OutboxEntry, type OutboxKind } from './db';
import { lineupUnionIn, type UnionRow } from './kept-lineups';
import type { QueuedSide } from './queued-side';

/** The round the newest queued "Start round N" of `rows` opens (0: none). */
export function openedBy(rows: readonly OutboxEntry[]): number {
  const opened = rows
    .filter((row) => kindOf(row) === 'round' && row.roundAction === 'advance')
    .map((row) => row.round ?? 0);
  return Math.max(0, ...opened);
}

/**
 * The round a hit or a card tapped now belongs to: the round the screen names, or the one a queued
 * "Start round N" opens. One rule for the write (`openRoundFor`) and the card button on a series
 * of duels (`cardKeyNow`, `duel-card-key.ts`). Here, beside the write: every page's sync reads
 * this file, and the key's module reaches the scoring screen's own imports.
 */
export function openDuelOf(round: number, queued: readonly OutboxEntry[]): number {
  return Math.max(round, openedBy(queued));
}

/** The round a hit or a card belongs to: the screen's, or the one a queued "Start round" opens. */
export async function openRoundFor(entry: { matchId: string; round?: number }): Promise<number> {
  const queued = await db.outbox.where('matchId').equals(entry.matchId).toArray();
  return openDuelOf(entry.round ?? 0, queued);
}

/**
 * The round a queued hit or card is of on the tablet, or null when the tablet
 * does not know (a row queued before rows kept their round): `padSeries` reads
 * that as the server's open round. (Not `pad-series.ts`'s `queuedRound`, which
 * puts a row against the server's open round.)
 *
 * The row's own round (`OutboxEntry.round`), and never under the round a
 * "Start round" queued BEFORE it opens: the queue goes out in order, so the
 * server counts the row in that round at least. That covers a hit queued while
 * its "Start round" was held in the inbox, and put behind it again by a Retry.
 */
export function roundOfQueuedRow(entry: OutboxEntry, opened: number): number | null {
  const round = Math.max(entry.round ?? 0, opened);
  return round > 0 ? round : null;
}

/** The bout's team on each corner; null for a corner that is no team. */
export interface BoutSides {
  red: string | null;
  blue: string | null;
}

/** The stamp fields of a queued row: a key only for a stamp that exists. */
export type RowStamps = Pick<OutboxEntry, 'redStamp' | 'blueStamp' | 'stamp'>;

/** Who is on for `teamId`, as `{ teamSlotId, position }`: a name has no reason to travel with a hit. */
function stampOf(union: readonly UnionRow[], teamId: string | null | undefined): SlotStamp | null {
  const on = teamId ? onPisteOf(union, teamId) : null;
  return on ? { teamSlotId: on.teamSlotId, position: on.position } : null;
}

/**
 * Who is on at the tap (slice 2b, call 6): a hit names the team of each corner (`sides`), a card
 * and a protest the team of their own side. Read from the kept line-ups and the queued changes
 * (call 4), in the transaction that adds the row (`reads` and `outbox` in it): a hit right behind
 * a Change fighter the screen has not drawn yet takes the new Fighter. No team, no line-up yet, or
 * a team with no names (no line-up row): no stamp, and no key.
 */
export async function stampsFor(
  entry: { matchId: string; kind?: OutboxKind },
  side: QueuedSide | undefined,
  sides: BoutSides | undefined,
): Promise<RowStamps> {
  const hit = kindOf(entry) === 'exchange';
  const own = side?.kind === 'team' ? side.id : null;
  if (hit ? !sides?.red && !sides?.blue : !own) return {};
  const union = await lineupUnionIn(entry.matchId);
  if (!hit) {
    const stamp = stampOf(union, own);
    return stamp ? { stamp } : {};
  }
  const redStamp = stampOf(union, sides?.red);
  const blueStamp = stampOf(union, sides?.blue);
  return { ...(redStamp ? { redStamp } : {}), ...(blueStamp ? { blueStamp } : {}) };
}
