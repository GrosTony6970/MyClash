/**
 * The declared pair this tablet follows for a bout (slice 5, Calls 10, 25 and 32): "next" and a
 * Reserve's number read it, never `match.orders`. This tablet's newest queued pair of the bout
 * (not a skip), else the pair it keeps from the server (`keptPairOf`), each only when its two
 * teams are the bout's two teams now (`teamIds`): a pair of another team (a re-fill since) is
 * none, kept or queued. A held pair is none: refused, it never comes back (Call 17).
 *
 * Read in ONE transaction over `outbox` and `reads`: the caller's when there is one (it must hold
 * both tables), its own otherwise. The send moves a pair from the queue to the kept row in one
 * transaction (`keepSentOrders`), so a read sees it in one place or the other, never in neither.
 * The preview (`readStandingRows`) and the write (`turnFor`, in `queueLineup`'s transaction) read
 * it with the rows they decide on.
 */
import type { DeclaredOrders } from '@myclash/types/lineups';
import Dexie from 'dexie';
import { db, type OrdersPair, type OutboxEntry } from './db';
import { isPairOf, keptPairOf } from './kept-orders';

/** A queued pair as the server will answer it: its id is the row's, its time the tap's. */
function declaredOf(row: OutboxEntry, pair: OrdersPair): DeclaredOrders {
  return {
    clientUuid: row.clientUuid,
    recordedAt: row.occurredAt,
    teams: pair.teams.map(({ teamId, places }) => ({
      teamId,
      places: places.map(({ position, teamSlotId, name }) => ({
        position,
        teamSlotId,
        name,
        removed: false,
      })),
    })),
  };
}

/** The bout's newest queued pair whose two teams are `teamIds`; null with none. */
async function queuedPairOf(
  matchId: string,
  teamIds: readonly string[],
): Promise<DeclaredOrders | null> {
  const rows = await db.outbox.where('matchId').equals(matchId).toArray();
  let newest: DeclaredOrders | null = null;
  for (const row of [...rows].sort((a, b) => a.id! - b.id!)) {
    const orders = row.kind === 'orders' ? row.orders : undefined;
    // A skip, or a row the store holds damaged (it meets its 400 when sent): no pair, never a throw
    // that would stop every "Change fighter" of the bout.
    if (!orders || !('teams' in orders) || !Array.isArray(orders.teams)) continue;
    const teams = orders.teams.map((team) => team.teamId);
    if (isPairOf(teams, teamIds)) newest = declaredOf(row, orders);
  }
  return newest;
}

/** The pair "next" and a Reserve's number follow for the bout; null: the Slot order. */
export function ordersIn(
  matchId: string,
  teamIds: readonly string[],
): Promise<DeclaredOrders | null> {
  const read = async () =>
    (await queuedPairOf(matchId, teamIds)) ?? (await keptPairOf(matchId, teamIds));
  // No second `db.transaction` inside the caller's: the decision and its rows share one.
  return Dexie.currentTransaction ? read() : db.transaction('r', db.outbox, db.reads, read);
}
