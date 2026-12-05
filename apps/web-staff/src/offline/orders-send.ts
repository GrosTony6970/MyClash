/**
 * How queued declared orders go to the server: `POST /matches/:id/orders` (slice 5). The pair of
 * both teams' Orders, or the skip ("Start without orders"). The server takes a pair once by its
 * `clientUuid`, and answers a resend with the bout's live pair. No tap time is sent (Call 3), and
 * no name: the teams' and the Fighters' names stay on the tablet.
 */
import { fetchRenewingLogin } from '@myclash/api-client';
import type { DeclaredOrdersAnswer } from '@myclash/types/lineups';
import { db, ordersKindOf, type OrderTeamEntry, type OrdersPair, type OutboxEntry } from './db';
import { keepOrdersIn } from './kept-orders';

/**
 * The body of the orders door (`CreateOrdersDto`). Typed here, not from the generated client: it
 * says `skip?: true`, and the server's DTO takes `teams`, `skip` and `replaces` as null for absent
 * (`apps/api/src/modules/orders/dto/orders.dto.ts`). The pad sends every optional field as null.
 */
export interface OrdersBody {
  clientUuid: string;
  teams: { teamId: string; places: { position: number; teamSlotId: string | null }[] }[] | null;
  skip: true | null;
  replaces: string | null;
}

/** What the door answers on a 2xx: the bout's live pair, or null. */
export interface OrdersAnswer {
  orders?: DeclaredOrdersAnswer;
}

const teamBody = ({ teamId, places }: OrderTeamEntry) => ({
  teamId,
  places: places.map(({ position, teamSlotId }) => ({ position, teamSlotId })),
});

/**
 * What a queued row says to the server, built at each send. Never throws: a throw in the send
 * reads as no network (`sendEntry`), and three such rows would end every pass. A row the store
 * holds damaged sends what it holds (no teams, at worst), and the server's 400 holds it in Review.
 */
export function ordersBody(entry: OutboxEntry): OrdersBody {
  const { clientUuid, orders } = entry;
  const kind = ordersKindOf(orders);
  if (kind === 'skip') return { clientUuid, teams: null, skip: true, replaces: null };
  try {
    const pair = kind === 'pair' ? (orders as OrdersPair) : null;
    const teams = pair ? pair.teams.map(teamBody) : null;
    return { clientUuid, teams, skip: null, replaces: pair?.replaces ?? null };
  } catch {
    return { clientUuid, teams: null, skip: null, replaces: null };
  }
}

export function postOrders(apiUrl: string, entry: OutboxEntry): Promise<Response> {
  return fetchRenewingLogin(apiUrl, `/api/v1/matches/${entry.matchId}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(ordersBody(entry)),
  });
}

/**
 * The server took the pair or the skip, or had it. Its answer, the bout's pair or its `null`, is
 * kept by `keepOrdersIn` with `arrivedAt`, the time the answer arrived (Call 23): the server
 * committed before it, so a read asked later sees the pair, and a read asked earlier, even during
 * the send, writes nothing over it. The row leaves the queue in the SAME transaction (over `reads`
 * and `outbox`, which `keepOrdersIn` joins): a read sees the row or the pair, never neither.
 */
export function keepSentOrders(
  entry: OutboxEntry,
  answer: OrdersAnswer | null,
  arrivedAt: number,
): Promise<void> {
  return db.transaction('rw', db.reads, db.outbox, async () => {
    await keepOrdersIn(entry.matchId, answer?.orders, arrivedAt);
    await db.outbox.delete(entry.id!);
  });
}
