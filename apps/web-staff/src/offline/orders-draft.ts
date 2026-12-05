/**
 * The half pair on the tablet (slice 5, ruling 1254; Calls 9, 10, 13, 15, 16): the first team's
 * Order, kept hidden until the second is entered, in ONE `reads` row `orders-draft/<matchId>`. It
 * is never in `outbox`: nothing of it leaves the tablet, and no count, bar or inbox line moves,
 * until both are entered (design `:1262`, Call 26). Then `queuePair` queues the pair as one
 * `orders` row and deletes the draft, in one transaction.
 *
 * The row also carries what the screen asked before the Start: `replaces`, the pair "Enter again"
 * set aside (Call 10), and `skipAtStart`, "Start without orders" (Call 9), which the Start's own
 * transaction turns into the skip row (`startIn`). A draft begun in a drill dies with that drill
 * (Call 13): read after it, it is none.
 *
 * Two tabs of one pad share the store (Call 16): each step is one transaction that reads before it
 * writes. No answer here names a member of the first Order.
 */
import type { DeclaredOrders } from '@myclash/types/lineups';
import {
  db,
  ordersKindOf,
  type BoutNames,
  type OrderTeamEntry,
  type OrdersChange,
  type OrdersPair,
  type OutboxEntry,
} from './db';
import { drillEndsAt, isDrillActive } from './drill';
import { tabletTime, type TabletTime } from './press-age';

/** Where the bout's draft lives in `reads`. */
export const ordersDraftKey = (matchId: string) => `orders-draft/${matchId}`;

export interface OrdersDraft {
  /** The first team's Order, names included; null once "Enter again" or "Start without orders". */
  first: OrderTeamEntry | null;
  /** The `clientUuid` of the pair "Enter again" set aside: the next pair names it. */
  replaces: string | null;
  /** "Start without orders" was tapped: the Start queues the skip with it. */
  skipAtStart: boolean;
  /** The end of the drill the first Order was entered in; null outside a drill. */
  drillEndsAt: number | null;
}

/** What the dialog may know of a draft: its step, and the first team's id. Never a name. */
export interface DraftState {
  state: 'none' | 'hidden' | 'replacing' | 'skipping';
  teamId: string | null;
}

/** A draft of a drill that has ended (run out, or ended early, or another one since) is none. */
const isLive = (draft: OrdersDraft) =>
  draft.drillEndsAt == null || (isDrillActive() && drillEndsAt() === draft.drillEndsAt);

/** The bout's draft as stored, inside the caller's transaction; undefined with none. */
const storedDraftOf = async (matchId: string) =>
  (await db.reads.get(ordersDraftKey(matchId)))?.body as OrdersDraft | undefined;

/** The bout's draft, inside the caller's transaction; null with none or a dead one. */
async function liveDraftOf(matchId: string): Promise<OrdersDraft | null> {
  const draft = await storedDraftOf(matchId);
  return draft && isLive(draft) ? draft : null;
}

const putDraft = (matchId: string, draft: OrdersDraft) =>
  db.reads.put({ path: ordersDraftKey(matchId), body: draft, fetchedAt: Date.now() });

/** A queued pair as the server will answer it: its id is the row's, its time the tap's. */
export function declaredOf(row: OutboxEntry, pair: OrdersPair): DeclaredOrders {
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

/** An `orders` row: no tap time is kept for the door (Call 3), only the queue's own fields. */
function ordersRow(matchId: string, bout: BoutNames, orders: OrdersChange, at: TabletTime) {
  const row: OutboxEntry = {
    kind: 'orders',
    clientUuid: crypto.randomUUID(),
    matchId,
    sequence: 0,
    occurredAt: new Date(at.wall).toISOString(),
    orders,
    bout,
    createdAt: at.wall,
    attempts: 0,
  };
  return row;
}

/**
 * Red's Confirm: keeps the first Order hidden. Writes only when the bout has no first Order yet
 * (another tab may have entered one: `'taken'`, nothing written). Clears a "Start without orders",
 * keeps the pair "Enter again" set aside, and notes the drill it is entered in.
 */
export function keepFirstOrder(matchId: string, order: OrderTeamEntry): Promise<'kept' | 'taken'> {
  return db.transaction('rw', db.reads, async () => {
    const draft = await liveDraftOf(matchId);
    if (draft?.first) return 'taken';
    await putDraft(matchId, {
      first: order,
      replaces: draft?.replaces ?? null,
      skipAtStart: false,
      drillEndsAt: isDrillActive() ? drillEndsAt() : null,
    });
    return 'kept';
  });
}

/**
 * Blue's Confirm: the pair, the draft's Order and `second`, queued as ONE `orders` row naming the
 * pair it replaces, and the draft deleted, in one transaction. `'gone'`: no first Order (another
 * tab queued it, or the Start deleted it). `'same_team'`: `second` is the draft's own team (two
 * tabs both at the first step); nothing is written. Answers the queued pair, for the reveal.
 */
export function queuePair(
  matchId: string,
  bout: BoutNames,
  second: OrderTeamEntry,
  at: TabletTime = tabletTime(),
): Promise<'gone' | 'same_team' | DeclaredOrders> {
  return db.transaction('rw', db.outbox, db.reads, async () => {
    const draft = await liveDraftOf(matchId);
    if (!draft?.first) return 'gone';
    if (draft.first.teamId === second.teamId) return 'same_team';
    const pair: OrdersPair = { teams: [draft.first, second], replaces: draft.replaces };
    const row = ordersRow(matchId, bout, pair, at);
    await db.outbox.add(row);
    await db.reads.delete(ordersDraftKey(matchId));
    return declaredOf(row, pair);
  });
}

/**
 * "Enter again" on the pair the screen shows (ruling 1253, Call 10): this tablet's queued pairs of
 * the bout leave the queue (its skip stays), and the draft remembers the pair the next one names,
 * which `ordersIn` sets aside meanwhile.
 *
 * Which pair it names (T10 review I-1, the controller's option b): a kept pair, the server's, is
 * named itself. A pair still QUEUED here was never live on the server, so the next pair takes over
 * what that one named (`replaces`, or its own id when it named none): kept K, "Enter again", Q1
 * queued with no network, "Enter again" on Q1, then Q2 names K, never Q1. Named, not fixed: Q1
 * already sent and its answer not back when "Enter again" is tapped. The draft names K. Q1's
 * answer lands and is kept, and the read after the send gives Q1 (kept, not set aside). The entry
 * is open, so it closes with `pad.blind.elsewhere` and the draft goes: Q2 is never entered. The
 * tablet follows Q1, which the server holds, and the official can enter again from there.
 */
export function enterAgain(
  matchId: string,
  shown: Pick<DeclaredOrders, 'clientUuid'>,
): Promise<void> {
  return db.transaction('rw', db.outbox, db.reads, async () => {
    const queued = await db.outbox
      .where('matchId')
      .equals(matchId)
      // A damaged row (`ordersKindOf`: neither) goes with the pairs; the skip stays.
      .filter((row) => row.kind === 'orders' && ordersKindOf(row.orders) !== 'skip')
      .toArray();
    const own = queued.find((row) => row.clientUuid === shown.clientUuid);
    const named = own ? ((own.orders as OrdersPair).replaces ?? own.clientUuid) : shown.clientUuid;
    await db.outbox.bulkDelete(queued.map((row) => row.id!));
    await putDraft(matchId, {
      first: null,
      replaces: named,
      skipAtStart: false,
      drillEndsAt: null,
    });
  });
}

/**
 * "Start without orders" (ruling 1257, Call 9): the first Order is deleted, the pair "Enter again"
 * set aside stays named, and nothing is queued: the Start that follows queues the skip
 * (`startIn`). A closed "Who starts?" leaves the queue as it was.
 */
export function markSkip(matchId: string): Promise<void> {
  return db.transaction('rw', db.reads, async () => {
    const draft = await liveDraftOf(matchId);
    await putDraft(matchId, {
      first: null,
      replaces: draft?.replaces ?? null,
      skipAtStart: true,
      drillEndsAt: null,
    });
  });
}

/**
 * The draft goes, unread, with its first Order, its skip mark and the pair it set aside: a pair
 * the server holds reached this tablet while an Order was being entered here
 * (`pad.blind.elsewhere`), or the Start follows a pair (`startFromOrders`; Call 9: a pair clears
 * the mark).
 */
export function dropDraft(matchId: string): Promise<void> {
  return db.transaction('rw', db.reads, () => db.reads.delete(ordersDraftKey(matchId)));
}

/**
 * The Start's part (Call 9), inside `queuePress`'s transaction and before its row: the skip row
 * when "Start without orders" was tapped, so the two land together or not at all, the skip first;
 * then the draft goes. With no draft (every individual bout) it writes nothing. A draft the tablet
 * cannot read does not stop the Start: it starts with no skip, and the line names the bout only.
 */
export async function startIn(
  press: { matchId: string; bout: BoutNames },
  at: TabletTime,
): Promise<void> {
  const key = ordersDraftKey(press.matchId);
  const read = await db.reads.get(key).catch((err: unknown) => {
    console.error(
      `[orders] the draft of bout ${press.matchId} could not be read at its Start`,
      err,
    );
    return undefined;
  });
  if (!read) return;
  if ((read.body as OrdersDraft | undefined)?.skipAtStart === true) {
    await db.outbox.add(ordersRow(press.matchId, press.bout, { skip: true }, at));
  }
  await db.reads.delete(key);
}

/**
 * The bout's step, for the dialog (Calls 15, 16): `hidden` with the first team's id (a colour
 * swap since is told by id), `replacing` after "Enter again", `skipping` after "Start without
 * orders". A draft of a drill read after that drill is deleted here (Call 13).
 */
export function draftState(matchId: string): Promise<DraftState> {
  return db.transaction('rw', db.reads, async () => {
    const draft = await storedDraftOf(matchId);
    if (!draft || !isLive(draft)) {
      if (draft) await db.reads.delete(ordersDraftKey(matchId));
      return { state: 'none', teamId: null };
    }
    if (draft.skipAtStart) return { state: 'skipping', teamId: null };
    if (draft.first) return { state: 'hidden', teamId: draft.first.teamId };
    return { state: draft.replaces ? 'replacing' : 'none', teamId: null };
  });
}

/** The pair "Enter again" set aside on this tablet, read in the caller's transaction (`ordersIn`). */
export async function setAsideIn(matchId: string): Promise<string | null> {
  return (await liveDraftOf(matchId))?.replaces ?? null;
}
