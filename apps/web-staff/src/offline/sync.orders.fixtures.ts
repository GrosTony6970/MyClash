/**
 * A team bout's declared orders in the tablet's queue (slice 5): the pair both teams entered, or
 * the skip ("Start without orders"). These helpers put such rows in the store; the server is
 * `sync.press.fixtures.ts`'s `mockServer`, answered here with `ordersTaken`.
 */
import type { DeclaredOrders } from '@myclash/types/lineups';
import {
  db,
  type OrderTeamEntry,
  type OrdersChange,
  type OrdersPair,
  type OutboxEntry,
} from './db';
import { keptOrdersKey } from './kept-orders';
import { LYON, PARIS } from './sync.lineup.fixtures';
import { AT_TEN, type Answer } from './sync.press.fixtures';

/** A team bout's words, as the bout screen shows them: the two teams. */
export const TEAM_BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };

/** Lyon declares Chloé 3, Anna 1, Ben 2. The names are the tablet's words, never posted. */
export const LYON_ORDER: OrderTeamEntry = {
  teamId: LYON,
  teamName: 'Lyon',
  places: [
    { position: 3, teamSlotId: 'slot-chloe', name: 'Chloé' },
    { position: 1, teamSlotId: 'slot-anna', name: 'Anna' },
    { position: 2, teamSlotId: 'slot-ben', name: 'Ben' },
  ],
};

/** Paris declares Marc 1, number 2 with no named member, Olga 3. */
export const PARIS_ORDER: OrderTeamEntry = {
  teamId: PARIS,
  teamName: 'Paris',
  places: [
    { position: 1, teamSlotId: 'slot-marc', name: 'Marc' },
    { position: 2, teamSlotId: null, name: null },
    { position: 3, teamSlotId: 'slot-olga', name: 'Olga' },
  ],
};

export const PAIR: OrdersPair = { teams: [LYON_ORDER, PARIS_ORDER], replaces: null };

/** The queue row of declared orders of bout `matchId` (the pair by default), `secondsAfterTen` after 10:00. */
export async function addOrders(
  orders: OrdersChange | undefined = PAIR,
  matchId = 'm1',
  secondsAfterTen = 0,
): Promise<OutboxEntry> {
  const at = AT_TEN.wall + secondsAfterTen * 1000;
  const row: OutboxEntry = {
    kind: 'orders',
    clientUuid: crypto.randomUUID(),
    matchId,
    sequence: 0,
    occurredAt: new Date(at).toISOString(),
    orders,
    bout: TEAM_BOUT,
    createdAt: at,
    attempts: 0,
  };
  return { ...row, id: await db.outbox.add(row) };
}

/** "Start without orders" of bout `matchId`. */
export const addSkip = (matchId = 'm1') => addOrders({ skip: true }, matchId);

/** The bout's pair as the server answers it: the queued pair, under the pad's id `clientUuid`. */
export function pairAnswer(clientUuid: string): DeclaredOrders {
  const placesOf = ({ places }: OrderTeamEntry) =>
    places.map(({ position, teamSlotId, name }) => ({
      position,
      teamSlotId,
      name,
      removed: false,
    }));
  return {
    clientUuid,
    recordedAt: '2026-10-10T11:00:00.000Z',
    teams: [
      { teamId: LYON, places: placesOf(LYON_ORDER) },
      { teamId: PARIS, places: placesOf(PARIS_ORDER) },
    ],
  };
}

/** The orders door's 2xx: the bout's live pair, or null. */
export const ordersTaken = (orders: DeclaredOrders | null): Answer => ({
  status: 201,
  body: { orders },
});

/** The pair the tablet keeps for bout `matchId`, with the time it is kept by. */
export const keptOrders = (matchId = 'm1') => db.reads.get(keptOrdersKey(matchId));

/** The kinds of the queued rows, in the order they will be sent. */
export async function queuedKinds(): Promise<string[]> {
  return (await db.outbox.orderBy('id').toArray()).map((row) => row.kind ?? 'exchange');
}

/** The kinds of the held rows, with their codes. */
export async function heldKinds(): Promise<string[]> {
  const rows = await db.rejected.orderBy('id').toArray();
  return rows.map((row) => `${row.kind ?? 'exchange'} ${row.rejectedCode ?? ''}`.trim());
}
