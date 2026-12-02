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
 */
import { nextTurnOf, onPisteOf } from '@myclash/types/lineups';
import { db, isSheetEntry, type LineupChange } from './db';
import { keptList } from './kept-bout';
import { lineupEntriesIn, type OwnTap, type UnionEntry, type UnionRow } from './kept-lineups';
import { lastRunOf } from './press-queue';

/** The pick of a change of fighter: what the official chose, before its turn is decided. */
export type LineupPick = Omit<LineupChange, 'turn' | 'rewrites'>;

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

/** A kept row of the hits, the cards or the protests: only its time and its void are read. */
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
 * The union with the side's change a pick written now rewrites (null: the pick is a new change),
 * read inside the caller's transaction over `outbox`, `reads`, `rejected` and `synced`.
 */
async function unionAndRewrite(matchId: string, teamId: string) {
  const [entries, sheetTimes, lastRunId] = await Promise.all([
    lineupEntriesIn(matchId),
    sheetTimesOf(matchId),
    lastRunOf(matchId),
  ]);
  const current = currentOf(entries, teamId);
  const rewritten = current && rewritesChange(current.tap, sheetTimes, lastRunId) ? current : null;
  return { entries, rewritten };
}

/**
 * The turn and the rewrite of `pick`, read inside the caller's transaction over `outbox`, `reads`,
 * `rejected` and `synced`. Null when the pick is who is on already: nothing is written.
 */
export async function turnFor(
  matchId: string,
  pick: LineupPick,
): Promise<Pick<LineupChange, 'turn' | 'rewrites'> | null> {
  const { entries, rewritten } = await unionAndRewrite(matchId, pick.teamId);
  const rows = entries.map(({ row }) => row);
  const on = onPisteOf(rows, pick.teamId);
  if (on?.position === pick.position && on.teamSlotId === pick.teamSlotId) return null;
  if (rewritten) return { turn: rewritten.row.turn, rewrites: rewritten.tap!.clientUuid };
  return { turn: nextTurnOf(rows, pick.teamId), rewrites: null };
}

/**
 * The rows a change of `teamId` picked now stands on (ruling 1187; T6 fix 2): the union without
 * the side's current change when a pick now rewrites it. That change never really happened (Ben
 * picked by mistake, then Chloé): the Fighter who leaves is the one on before it (Anna), and
 * Chloé takes Anna's number. "Change fighter" builds its question on these rows. The same rule as
 * `turnFor`, in ONE read transaction over the same four tables; `turnFor` decides again when the
 * pick is written.
 */
export function readStandingRows(matchId: string, teamId: string): Promise<UnionRow[]> {
  return db.transaction('r', [db.outbox, db.reads, db.rejected, db.synced], async () => {
    const { entries, rewritten } = await unionAndRewrite(matchId, teamId);
    return entries.filter((entry) => entry !== rewritten).map(({ row }) => row);
  });
}
