/**
 * The line-ups of a bout the tablet keeps (slice 2b, call 3), and who is on from them and the
 * queue (call 4). Who is on is read from the Dexie copy only: the screen, the stamp of a hit and the
 * choice "rewrite or new turn" never read a raw answer of the server.
 *
 * THE RACE. A list read asked before a send can land after the sent row was merged in ("two reads
 * that write one copy", ENGINEERING_LESSONS). A same-turn rewrite (ruling 1187) keeps the row's id
 * and changes who is on, so "the last answer wins" would put the old Fighter back, and the next hit
 * would be stamped with him (ruling 1178 has no "who" edit). So the copy merges by row id and never
 * drops a row: the later version wins, and a void is sticky.
 */
import type { LineupRow } from '@myclash/types/lineups';
import { db, kindOf, type LineupChange, type OutboxEntry } from './db';

/** Where the list lives in `reads`: `kept-bout.ts` names its lists so, and asks here for this one. */
export const keptLineupsKey = (matchId: string) => `lineups/${matchId}`;

/**
 * A kept row, with the fields only this tablet writes (never posted, never on the wire). They say
 * the row's pick was tapped HERE (call 5): `tappedAt` is the tap (the queued row's `createdAt`, the
 * tablet's clock), `clientUuid` the tap's id (a rewrite names it), `outboxId` its place in the queue.
 */
export interface KeptLineupRow extends LineupRow {
  tappedAt?: number;
  clientUuid?: string;
  outboxId?: number;
}

/**
 * A queued change of fighter, as the union reads it: a queue row of kind `lineup`
 * (`lineup-queue.ts`), with its `lineup` fields.
 */
export type QueuedLineup = Pick<OutboxEntry, 'id' | 'clientUuid' | 'createdAt' | 'occurredAt'> & {
  lineup: LineupChange;
};

/**
 * A change tapped on THIS tablet (call 5): queued, or kept with its local fields. `tappedAt` is the
 * tap (the tablet's clock), `clientUuid` the tap's id (a rewrite names it), `outboxId` its place in
 * the queue (compared with the bout's run mark, `lastRunOf`).
 */
export interface OwnTap {
  tappedAt: number;
  clientUuid: string;
  outboxId: number;
}

/** A row of the union, with its tap when it was tapped on this tablet; null otherwise. */
export interface UnionEntry {
  row: UnionRow;
  tap: OwnTap | null;
}

/** What who is on reads of a row: `onPisteOf` and `nextTurnOf` take it. */
export type UnionRow = Pick<
  LineupRow,
  | 'teamId'
  | 'turn'
  | 'position'
  | 'teamSlotId'
  | 'name'
  | 'removed'
  | 'occurredAt'
  | 'voided'
  | 'duel'
>;

/** The same member at the same number, for the same duel (none, absent or null, is one value). */
const samePick = (a: LineupRow, b: LineupRow) =>
  a.position === b.position &&
  a.teamSlotId === b.teamSlotId &&
  (a.duel ?? null) === (b.duel ?? null);

/**
 * One row's copy after a merge. The later `recordedAt` wins (an overwrite moves it forward by at
 * least 1 ms, 2a call 2), compared as times (the two doors write one form, never compare the text);
 * on a tie the kept copy stays. `voided` is sticky: no door un-voids a line-up row. The local fields
 * stay while the winning copy names the same pick; another pick is another tablet's later tap, and
 * they all go (the next change is then a new turn).
 */
function mergedCopy(kept: KeptLineupRow, incoming: KeptLineupRow): KeptLineupRow {
  const later = Date.parse(incoming.recordedAt) > Date.parse(kept.recordedAt);
  const [winner, other] = later ? [incoming, kept] : [kept, incoming];
  const copy = { ...winner, voided: kept.voided || incoming.voided };
  if (copy.tappedAt === undefined && other.tappedAt !== undefined && samePick(winner, other)) {
    copy.tappedAt = other.tappedAt;
    copy.clientUuid = other.clientUuid;
    copy.outboxId = other.outboxId;
  }
  return copy;
}

/** The kept list after `incoming` (an answer of the server): merged by id; a row absent stays. */
export function mergeLineupRows(
  kept: readonly KeptLineupRow[],
  incoming: readonly KeptLineupRow[],
): KeptLineupRow[] {
  const byId = new Map(kept.map((row) => [row.id, row]));
  for (const row of incoming) {
    const held = byId.get(row.id);
    byId.set(row.id, held ? mergedCopy(held, row) : row);
  }
  return [...byId.values()];
}

async function keptRows(matchId: string): Promise<KeptLineupRow[]> {
  const read = await db.reads.get(keptLineupsKey(matchId));
  return (read?.body as KeptLineupRow[] | undefined) ?? [];
}

/** Merges `rows` into the bout's kept list, in one transaction (`keepList` sends this one here). */
export async function keepLineups(matchId: string, rows: readonly KeptLineupRow[]): Promise<void> {
  await db.transaction('rw', db.reads, async () => {
    const body = mergeLineupRows(await keptRows(matchId), rows);
    await db.reads.put({ path: keptLineupsKey(matchId), body, fetchedAt: Date.now() });
  });
}

/**
 * The pad's own Reset was answered 2xx (ruling 1203): every kept row of the bout is voided at
 * once, so a list read that fails after it cannot leave the cancelled line-up on the screen, and
 * "Who starts?" is asked for the bout fought again. A read that lands later cannot undo it.
 */
export async function voidKeptLineups(matchId: string): Promise<void> {
  await db.transaction('rw', db.reads, async () => {
    const read = await db.reads.get(keptLineupsKey(matchId));
    if (!read) return;
    const body = (read.body as KeptLineupRow[]).map((row) => ({ ...row, voided: true }));
    await db.reads.put({ ...read, body });
  });
}

const sameTurn = (row: Pick<LineupRow, 'teamId' | 'turn'>) => `${row.teamId}/${row.turn}`;

const fromQueue = ({ lineup, occurredAt }: QueuedLineup): UnionRow => ({
  teamId: lineup.teamId,
  turn: lineup.turn,
  position: lineup.position,
  teamSlotId: lineup.teamSlotId,
  name: lineup.name,
  removed: false,
  occurredAt,
  voided: false,
  duel: lineup.duel ?? null,
});

/**
 * Who is on, from the kept rows that are not voided and the bout's queued rows: at most ONE row per
 * team and turn. Within a turn a queued row beats a kept row, and a later queued row (by outbox id)
 * beats an earlier one; but a queued row loses to a kept row tapped here later in the queue (its
 * `outboxId` above the queued row's id): a held row put back by a Retry keeps its old id, and must
 * not name its old pick over the one tapped after it. Queue order, not the tablet's clock, which a
 * network correction can move backwards (closing B Minor 2, as the run mark). A kept row of another
 * tablet has no tap, and loses.
 */
export function lineupUnion(
  kept: readonly KeptLineupRow[],
  queued: readonly QueuedLineup[],
): UnionRow[] {
  return lineupUnionEntries(kept, queued).map(({ row }) => row);
}

/** A kept row's tap, when its local fields say it was tapped here. */
const keptTap = ({ tappedAt, clientUuid, outboxId }: KeptLineupRow): OwnTap | null =>
  tappedAt !== undefined && clientUuid !== undefined && outboxId !== undefined
    ? { tappedAt, clientUuid, outboxId }
    : null;

/** The union of `lineupUnion`, each row with its tap on this tablet (call 5). */
export function lineupUnionEntries(
  kept: readonly KeptLineupRow[],
  queued: readonly QueuedLineup[],
): UnionEntry[] {
  const byTurn = new Map<string, UnionEntry>();
  for (const row of kept) {
    if (row.voided) continue;
    const now = byTurn.get(sameTurn(row));
    if (!now || Date.parse(row.occurredAt) > Date.parse(now.row.occurredAt)) {
      byTurn.set(sameTurn(row), { row, tap: keptTap(row) });
    }
  }
  for (const entry of [...queued].sort((a, b) => (a.id ?? 0) - (b.id ?? 0))) {
    const now = byTurn.get(sameTurn(entry.lineup));
    if (now?.tap && now.tap.outboxId > (entry.id ?? 0)) continue;
    const { id, clientUuid, createdAt } = entry;
    const tap = id === undefined ? null : { tappedAt: createdAt, clientUuid, outboxId: id };
    byTurn.set(sameTurn(entry.lineup), { row: fromQueue(entry), tap });
  }
  return [...byTurn.values()];
}

// Read by kind: no other row of the queue names a change of fighter. A row of the kind with no
// change in it is damaged: the send holds it (`sync.ts`).
export const isQueuedLineup = (row: OutboxEntry): row is OutboxEntry & QueuedLineup =>
  kindOf(row) === 'lineup' && row.lineup !== undefined;

/** The union of the bout, read inside the caller's transaction over `reads` and `outbox`. */
export async function lineupUnionIn(matchId: string): Promise<UnionRow[]> {
  return (await lineupEntriesIn(matchId)).map(({ row }) => row);
}

/** The union with its taps, read inside the caller's transaction over `reads` and `outbox`. */
export async function lineupEntriesIn(matchId: string): Promise<UnionEntry[]> {
  const [kept, rows] = await Promise.all([
    keptRows(matchId),
    db.outbox.where('matchId').equals(matchId).toArray(),
  ]);
  return lineupUnionEntries(kept, rows.filter(isQueuedLineup));
}

/**
 * The union in ONE read transaction: a send's 2xx merges its answer and deletes its queued row in
 * one transaction, so it lands wholly before or wholly after this read. Two reads could see the
 * queue without the row and the kept list without the answer.
 */
export function readLineupUnion(matchId: string): Promise<UnionRow[]> {
  return db.transaction('r', db.reads, db.outbox, () => lineupUnionIn(matchId));
}
