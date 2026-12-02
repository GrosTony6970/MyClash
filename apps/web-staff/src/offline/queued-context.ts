/**
 * What a row about to join the queue reads of the rows queued before it, inside
 * the transaction that adds it (`enqueue`): the screen may not have drawn them yet.
 */
import { db, kindOf } from './db';

/** The round a hit or a card belongs to: the screen's, or the one a queued "Start round" opens. */
export async function openRoundFor(entry: { matchId: string; round?: number }): Promise<number> {
  const queued = await db.outbox.where('matchId').equals(entry.matchId).toArray();
  const opened = queued
    .filter((row) => kindOf(row) === 'round' && row.roundAction === 'advance')
    .map((row) => row.round ?? 0);
  return Math.max(entry.round ?? 0, ...opened);
}
