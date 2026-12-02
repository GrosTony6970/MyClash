/**
 * A team bout on a table with no wifi: the official picks who starts, then changes fighters. The
 * tablet's queue holds the changes with the hits and the presses. These helpers put such rows in
 * the store; `sync.press.fixtures.ts` stands in for the server (its line-up door included).
 */
import { db, type LineupChange, type OutboxEntry } from './db';
import { keptLineupsKey, type KeptLineupRow } from './kept-lineups';
import { lineupRow } from './lineup-queue';
import { AT_TEN, BOUT, clearStore } from './sync.press.fixtures';

export const LYON = 'team-lyon';
export const PARIS = 'team-paris';

/** Three of Lyon's members, each as number 1. */
export const ANNA = { position: 1, teamSlotId: 'slot-anna', name: 'Anna' };
export const BEN = { position: 1, teamSlotId: 'slot-ben', name: 'Ben' };
export const CHLOE = { position: 1, teamSlotId: 'slot-chloe', name: 'Chloé' };

/** The store, the kept lists included (`clearStore` leaves `reads`). */
export async function clearAll(): Promise<void> {
  await clearStore();
  await db.reads.clear();
}

/**
 * A change of fighter of bout `matchId`, `secondsAfterTen` after 10:00: Lyon's turn 1, Anna as
 * number 1, no rewrite, unless `over` says otherwise. Its turn is the test's, as written: the
 * queue's own decision (`queueLineup`, call 5) is tested in `lineup-turn.test.ts`.
 */
export async function addLineup(
  over: Partial<LineupChange> = {},
  matchId = 'm1',
  secondsAfterTen = 0,
): Promise<OutboxEntry> {
  const ms = secondsAfterTen * 1000;
  const row = lineupRow(
    {
      matchId,
      bout: BOUT,
      lineup: { teamId: LYON, teamName: 'Lyon', turn: 1, ...ANNA, rewrites: null, ...over },
    },
    { wall: AT_TEN.wall + ms, page: AT_TEN.page + ms, origin: AT_TEN.origin },
  );
  return { ...row, id: await db.outbox.add(row) };
}

/** The bout's kept line-up rows. */
export async function keptLineups(matchId = 'm1'): Promise<KeptLineupRow[]> {
  const read = await db.reads.get(keptLineupsKey(matchId));
  return (read?.body as KeptLineupRow[] | undefined) ?? [];
}
