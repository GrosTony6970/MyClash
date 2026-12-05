/**
 * The declared pair this tablet follows for a bout (slice 5, Calls 10, 25 and 32): "next" and a
 * Reserve's number read it, never `match.orders`. This tablet's newest queued pair of the bout
 * (not a skip) when no pair is kept or it replaces the kept one, else the pair it keeps from the
 * server (`keptPairOf`), each only when its two teams are the bout's two teams now (`teamIds`): a
 * pair of another team (a re-fill since) is none, kept or queued. A held pair is none: refused, it
 * never comes back (Call 17). A kept pair "Enter again" set aside (the draft's `replaces`,
 * `orders-draft.ts`) is none until the draft goes.
 *
 * Read in ONE transaction over `outbox` and `reads`: the caller's when there is one (it must hold
 * both tables), its own otherwise. The send moves a pair from the queue to the kept row in one
 * transaction (`keepSentOrders`), so a read sees it in one place or the other, never in neither.
 * The preview (`readStandingRows`) and the write (`turnFor`, in `queueLineup`'s transaction) read
 * it with the rows they decide on.
 */
import type { DeclaredOrders } from '@myclash/types/lineups';
import Dexie from 'dexie';
import { db } from './db';
import { isPairOf, isPairShape, keptPairOf } from './kept-orders';
import { declaredOf, setAsideIn } from './orders-draft';

/** The bout's newest queued pair whose two teams are `teamIds`, and the pair it replaces. */
async function queuedPairOf(matchId: string, teamIds: readonly string[]) {
  const rows = await db.outbox.where('matchId').equals(matchId).toArray();
  let newest: { pair: DeclaredOrders; replaces: string | null } | null = null;
  for (const row of [...rows].sort((a, b) => a.id! - b.id!)) {
    const orders = row.kind === 'orders' ? row.orders : undefined;
    // A skip, or a row the store holds damaged (it meets its 400 when sent), a string or a number
    // included (`in` throws on one): no pair, never a throw that would stop every "Change fighter".
    if (typeof orders !== 'object' || !orders || !('teams' in orders) || !isPairShape(orders)) {
      continue;
    }
    const teams = orders.teams.map((team) => team.teamId);
    if (isPairOf(teams, teamIds)) {
      newest = { pair: declaredOf(row, orders), replaces: orders.replaces ?? null };
    }
  }
  return newest;
}

/**
 * The queued pair counts only when no pair is kept, or when it replaces the kept one ("Enter
 * again"). Else the server will refuse it (`orders_already_declared`, ruling 1255), and a number
 * written from it would stay (ruling 1178): the kept pair wins, unless the draft sets it aside.
 */
async function pairOf(matchId: string, teamIds: readonly string[]) {
  const queued = await queuedPairOf(matchId, teamIds);
  const kept = await keptPairOf(matchId, teamIds);
  if (queued && (!kept || queued.replaces === kept.clientUuid)) return queued.pair;
  return kept && kept.clientUuid !== (await setAsideIn(matchId)) ? kept : null;
}

/** The pair "next" and a Reserve's number follow for the bout; null: the Slot order. */
export function ordersIn(
  matchId: string,
  teamIds: readonly string[],
): Promise<DeclaredOrders | null> {
  const read = () => pairOf(matchId, teamIds);
  // No second `db.transaction` inside the caller's: the decision and its rows share one.
  return Dexie.currentTransaction ? read() : db.transaction('r', db.outbox, db.reads, read);
}
