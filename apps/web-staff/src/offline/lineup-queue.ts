/**
 * A change of fighter in the tablet's queue (slice 2b, call 2): "Who starts?" and "Change fighter"
 * of a team bout. A row of the same queue as the hits and the presses, with kind `lineup`, so it
 * waits for the network with them. It is no hit: its sequence is 0, as a press's, which never
 * moves the bout's next number. It is no tap either, and it does not hold its bout
 * (`holdsItsBout`): refused, it holds only itself (ruling 1192).
 *
 * The send is `lineup-send.ts`; this is the store.
 */
import type { LineupRow } from '@myclash/types/lineups';
import { db, type BoutNames, type LineupChange, type OutboxEntry } from './db';
import { keepLineups, type KeptLineupRow } from './kept-lineups';
import { tabletTime, type TabletTime } from './press-age';

/**
 * Writes one change of fighter on the tablet. Returns its row. The turn, and the change it
 * rewrites (none by default), are the caller's (the decision of call 5 is not made here).
 */
export async function queueLineup(
  change: {
    matchId: string;
    bout: BoutNames;
    lineup: Omit<LineupChange, 'rewrites'> & { rewrites?: string | null };
  },
  at: TabletTime = tabletTime(),
): Promise<OutboxEntry> {
  const row: OutboxEntry = {
    kind: 'lineup',
    clientUuid: crypto.randomUUID(),
    matchId: change.matchId,
    sequence: 0,
    occurredAt: new Date(at.wall).toISOString(),
    lineup: { ...change.lineup, rewrites: change.lineup.rewrites ?? null },
    pressedPerf: at.page,
    pressOrigin: at.origin,
    bout: change.bout,
    createdAt: at.wall,
    attempts: 0,
  };
  return { ...row, id: await db.outbox.add(row) };
}

/**
 * The server took the change (or had it: a resend is answered with the saved row). Its answer is
 * merged into the bout's kept line-ups and the queued row leaves, in ONE transaction: a read of who
 * is on lands wholly before or wholly after, never between (`readLineupUnion`). Nothing goes to
 * `synced`: it holds the sheet's entries only.
 *
 * The kept row takes the tap's local fields (`tappedAt`, `clientUuid`, `outboxId`; never posted)
 * only when the answer names this row's own pick. Another pick is another tablet's later tap that
 * won the turn, or a pick whose member was deleted since (the server keeps the number with no
 * row): the next change is then a new turn.
 */
export function keepSentLineup(entry: OutboxEntry, answer: LineupRow): Promise<void> {
  return db.transaction('rw', db.reads, db.outbox, async () => {
    const pick = entry.lineup;
    const own =
      pick !== undefined &&
      answer.position === pick.position &&
      answer.teamSlotId === pick.teamSlotId;
    const kept: KeptLineupRow = own
      ? { ...answer, tappedAt: entry.createdAt, clientUuid: entry.clientUuid, outboxId: entry.id }
      : answer;
    await keepLineups(entry.matchId, [kept]);
    await db.outbox.delete(entry.id!);
  });
}
