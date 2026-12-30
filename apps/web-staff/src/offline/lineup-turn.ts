/**
 * Rewrite or new turn (slice 2b, call 5; rulings 1187, 1190, 1226): what a change of fighter writes.
 * Ben is picked by mistake and Chloé is picked before the clock runs and before any entry: that is
 * ONE change, the turn of Ben's, naming Ben's tap (`rewrites`), so the server lets it win. Anything
 * else is a new change: a sheet entry since (a hit, a card, a protest), a Start or a Resume since,
 * or a current change not tapped on this tablet.
 *
 * Read inside `queueLineup`'s ONE transaction over `outbox`, `reads`, `rejected` and `synced`, never
 * from the screen's copy: a row sent a second ago (Ben, online, gone from the queue) still counts
 * as tapped here through its kept local fields.
 *
 * A Reserve's number is decided here too, from the same read (T10 fix round): the screen's number
 * is a preview. Story: a hit waits in the queue; Ben is picked by mistake; the correction dialog
 * reads "rewrite" and shows Chloé as Anna's 1; while it is open the hit is sent, so Confirm writes
 * a new turn, and Chloé must take Ben's 2. The number and the turn come from one read.
 */
import { duelPairOf } from '@myclash/types/duels';
import { nextTurnOf, onPisteOf, orderOf, type DeclaredOrders } from '@myclash/types/lineups';
import { reserveNumberOf } from '../lib/reserve-number';
import { db, isSheetEntry, type LineupChange } from './db';
import { keptList } from './kept-bout';
import { lineupEntriesIn, type OwnTap, type UnionEntry, type UnionRow } from './kept-lineups';
import { ordersIn } from './orders-store';
import { lastRunOf } from './press-queue';

/**
 * The pick of a change of fighter: who the official chose, before its turn is decided. `position`
 * is a seat's own number; null for a Reserve, whose number the queue decides (`reserveNumberOf`).
 * In a series of duels, `duel` is the duel it is for and `rounds` the plan's regular duels (a duel
 * past them is the extra one, Call 29): both or neither, so a duel pick cannot forget its plan.
 * `rounds` is never stored (`queueLineup`).
 */
export type LineupPick = Omit<LineupChange, 'turn' | 'rewrites' | 'position' | 'duel'> & {
  position: number | null;
} & ({ duel?: null; rounds?: undefined } | { duel: number; rounds: number });

/**
 * Does a new change rewrite the side's current one? Only when that change was tapped on this
 * tablet (`current`), no Start or Resume was tapped here after it (`lastRunId`, by queue order;
 * ruling 1226), and no sheet entry of the bout has a time at or after its tap (ruling 1190).
 */
export function rewritesChange(
  current: OwnTap | null,
  sheetTimes: readonly number[],
  lastRunId: number | undefined,
): boolean {
  if (current === null) return false;
  if (lastRunId !== undefined && lastRunId >= current.outboxId) return false;
  return sheetTimes.every((time) => time < current.tappedAt);
}

/** A kept row of the hits, the cards, the score corrections or the protests: only its time and its void are read. */
interface KeptEntry {
  occurredAt?: string;
  occurred_at?: string;
  voided?: boolean;
}

/**
 * The times of the bout's sheet entries the tablet knows: the kept lists (not voided), the queued
 * and the held ones (their tap), and the sent ones no list read has brought yet (`synced`: their
 * tap too, closing B Minor 1; a hit tapped before a mistaken pick and sent after it is no entry
 * since it. A row of an older pad has no tap: its send's time stands in, which can only make a
 * new turn).
 */
async function sheetTimesOf(matchId: string): Promise<number[]> {
  const [queued, held, sent, ...lists] = await Promise.all([
    db.outbox.where('matchId').equals(matchId).toArray(),
    db.rejected.where('matchId').equals(matchId).toArray(),
    db.synced.where('matchId').equals(matchId).toArray(),
    keptList<KeptEntry>(matchId, 'exchanges'),
    keptList<KeptEntry>(matchId, 'penalties'),
    keptList<KeptEntry>(matchId, 'score-corrections'),
    keptList<KeptEntry>(matchId, 'protests'),
  ]);
  const kept = lists
    .flatMap((rows) => rows ?? [])
    .filter((row) => !row.voided)
    .map((row) => Date.parse(row.occurredAt ?? row.occurred_at ?? ''));
  const tapped = [...queued, ...held].filter(isSheetEntry).map((row) => Date.parse(row.occurredAt));
  const sentAt = sent.map((row) => (row.occurredAt ? Date.parse(row.occurredAt) : row.syncedAt));
  return [...kept, ...tapped, ...sentAt].filter(Number.isFinite);
}

/** The side's current change: the union row of its highest turn. */
function currentOf(entries: readonly UnionEntry[], teamId: string): UnionEntry | null {
  let current: UnionEntry | null = null;
  for (const entry of entries) {
    if (entry.row.teamId !== teamId) continue;
    if (current === null || entry.row.turn > current.row.turn) current = entry;
  }
  return current;
}

/**
 * The union; for a side, the change a pick written now rewrites (null: the pick is a new change);
 * and the rows that pick stands on (the union without that change). Read inside the caller's
 * transaction over `outbox`, `reads`, `rejected` and `synced`. A pick for a duel rewrites only a
 * current change of that same duel (correction 4: David for duel 4 never takes Chloé's duel-3
 * turn); `duel` null (a relay pick) asks as before 6b, whatever the current change's duel.
 */
async function unionAndRewrites(matchId: string) {
  const [entries, sheetTimes, lastRunId] = await Promise.all([
    lineupEntriesIn(matchId),
    sheetTimesOf(matchId),
    lastRunOf(matchId),
  ]);
  const rewrittenOf = (teamId: string, duel: number | null): UnionEntry | null => {
    const current = currentOf(entries, teamId);
    if (current === null || (duel !== null && (current.row.duel ?? null) !== duel)) return null;
    return rewritesChange(current.tap, sheetTimes, lastRunId) ? current : null;
  };
  const standingOf = (rewritten: UnionEntry | null) =>
    entries.filter((entry) => entry !== rewritten).map(({ row }) => row);
  return { rows: entries.map(({ row }) => row), rewrittenOf, standingOf };
}

/**
 * The turn, the rewrite and the number of `pick`, read inside the caller's transaction over
 * `outbox`, `reads`, `rejected` and `synced`. A Reserve's number comes from the same read as the
 * turn (`reserveNumberOf`), with the team's declared Order this tablet holds for the bout's two
 * teams now (`teamIds`; `ordersIn`, slice 5 Call 32: the preview's filter). Null when the pick is
 * who is on already: nothing is written. For a duel's pick, "who is on already" is the duel's own
 * pair (`duelPairOf`): Ben on since duel 1 and picked for duel 2 writes a row of duel 2.
 */
export async function turnFor(
  matchId: string,
  pick: LineupPick,
  teamIds: readonly string[],
): Promise<Pick<LineupChange, 'turn' | 'rewrites' | 'position'> | null> {
  const [{ rows, rewrittenOf, standingOf }, orders] = await Promise.all([
    unionAndRewrites(matchId),
    ordersIn(matchId, teamIds),
  ]);
  const duel = typeof pick.duel === 'number' ? { duel: pick.duel, rounds: pick.rounds } : null;
  const rewritten = rewrittenOf(pick.teamId, duel?.duel ?? null);
  const order = orderOf(orders, pick.teamId);
  const standing = standingOf(rewritten);
  const position =
    pick.position ?? reserveNumberOf(standing, pick.teamId, pick.teamSlotId, order, duel);
  const on = duel ? duelPairOf(rows, pick.teamId, duel.duel) : onPisteOf(rows, pick.teamId);
  if (on?.position === position && on.teamSlotId === pick.teamSlotId) return null;
  if (rewritten) return { turn: rewritten.row.turn, rewrites: rewritten.tap!.clientUuid, position };
  return { turn: nextTurnOf(rows, pick.teamId), rewrites: null, position };
}

/** What a picker's question stands on: the union, and the standing rows of each side asked. */
export interface PickerRows {
  union: UnionRow[];
  /** By team id: the rows a change of that side picked now stands on. */
  standing: Record<string, UnionRow[]>;
  /** The bout's declared pair this tablet holds (`ordersIn`); null: none, "next" in Slot order. */
  orders: DeclaredOrders | null;
}

/**
 * The rows a change of each of `teamIds` picked now stands on (ruling 1187; T6 fix 2, T10 fix):
 * the union without the side's current change when a pick now rewrites it. That change never
 * really happened (Ben picked by mistake, then Chloé): the Fighter who leaves is the one on before
 * it (Anna), and Chloé takes Anna's number. "Change fighter" and "Who starts?" (its numbers) build
 * on these rows; "Who starts?" pre-fills from the whole union (who is on now). The same rule as
 * `turnFor`, in ONE read transaction over the same four tables, with the declared pair of the
 * bout's teams (`teamIds`, both: the pair's two-team test). What the question shows is a
 * preview: `turnFor` decides the turn and a Reserve's number again when the pick is written.
 * `duel` is the duel asked about (null: none), so a duel's pick stands on the rows `turnFor` reads
 * for it: it rewrites only a change of its own duel.
 */
export function readStandingRows(
  matchId: string,
  teamIds: readonly string[],
  duel: number | null,
): Promise<PickerRows> {
  return db.transaction('r', [db.outbox, db.reads, db.rejected, db.synced], async () => {
    const [{ rows, rewrittenOf, standingOf }, orders] = await Promise.all([
      unionAndRewrites(matchId),
      ordersIn(matchId, teamIds),
    ]);
    return {
      union: rows,
      standing: Object.fromEntries(
        teamIds.map((teamId) => [teamId, standingOf(rewrittenOf(teamId, duel))]),
      ),
      orders,
    };
  });
}
