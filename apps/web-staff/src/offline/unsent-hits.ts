import { db, kindOf } from './db';

/**
 * Does the tablet still hold a hit of this bout, waiting to be sent or refused into Review? A hit
 * names a colour, never a Fighter: sent after a colour swap, it would count for the other one. A
 * card and a protest name their side, so they follow it.
 */
export async function holdsUnsentHit(matchId: string): Promise<boolean> {
  // One read: a hit that the server refuses moves from one store to the other.
  const rows = await db.transaction('r', db.outbox, db.rejected, async () => [
    ...(await db.outbox.where('matchId').equals(matchId).toArray()),
    ...(await db.rejected.where('matchId').equals(matchId).toArray()),
  ]);
  return rows.some((row) => kindOf(row) === 'exchange');
}
