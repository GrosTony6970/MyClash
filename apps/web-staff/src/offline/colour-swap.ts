import { db, kindOf, type OutboxEntry } from './db';

/** A hit names a colour, never a Fighter, and so does "Duel lost". A card and a protest name their side. */
const namesAColour = (row: Omit<OutboxEntry, 'id'>): boolean =>
  kindOf(row) === 'exchange' || (row.lost !== undefined && row.lost !== 'both');

/**
 * The colour swap, sent only when the tablet holds nothing of the bout that names a colour, waiting to
 * be sent or refused into Review: sent after the swap, it would count for the other side. `waits`:
 * nothing was sent.
 */
export async function swapColoursWhenSent<T>(
  matchId: string,
  send: () => Promise<T>,
): Promise<T | 'waits'> {
  // One read: a row that the server refuses moves from one store to the other.
  const rows = await db.transaction('r', db.outbox, db.rejected, async () => [
    ...(await db.outbox.where('matchId').equals(matchId).toArray()),
    ...(await db.rejected.where('matchId').equals(matchId).toArray()),
  ]);
  return rows.some(namesAColour) ? 'waits' : send();
}
