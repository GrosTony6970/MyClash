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
import type { SwapDue } from '@myclash/types/team-swap';
import { db, type BoutNames, type LineupChange, type OutboxEntry } from './db';
import { keepLineups, type KeptLineupRow } from './kept-lineups';
import { turnFor, type LineupPick } from './lineup-turn';
import { tabletTime, type TabletTime } from './press-age';
import { answerSwap } from './swap-answers';

/**
 * Writes one change of fighter on the tablet: the official's pick, with its turn and the change it
 * rewrites decided in the SAME `rw` transaction that adds the row (call 5, `turnFor`): over
 * `outbox`, `reads`, `rejected` and `synced`, so no send, read or tap lands between the decision
 * and the row. Returns its row; null when the pick is who is on already (no row is written).
 *
 * `answer`: the swap due on the side at the ask (call 12), answered in this transaction: the change
 * and its answer land together or not at all. A pick of who is on writes no row, and still answers.
 *
 * `teamIds`: the bout's two team ids now (slice 5, Call 32). A Reserve's number follows the declared
 * pair only when its two teams are these, the same test as the preview's (`readStandingRows`).
 */
export function queueLineup(
  change: {
    matchId: string;
    bout: BoutNames;
    teamIds: readonly string[];
    pick: LineupPick;
    answer?: SwapDue;
  },
  at: TabletTime = tabletTime(),
): Promise<OutboxEntry | null> {
  return db.transaction('rw', [db.outbox, db.reads, db.rejected, db.synced], async () => {
    const decided = await turnFor(change.matchId, change.pick, change.teamIds);
    if (change.answer) await answerSwap(change.matchId, [change.answer]);
    if (decided === null) return null;
    // `rounds` is the plan the turn was decided with, not a field of the change: never stored.
    const { rounds: _plan, ...pick } = change.pick;
    const row = lineupRow({ ...change, lineup: { ...pick, ...decided } }, at);
    return { ...row, id: await db.outbox.add(row) };
  });
}

/** The queue row of a change whose turn is decided: kind `lineup`, sequence 0, as a press. */
export function lineupRow(
  change: { matchId: string; bout: BoutNames; lineup: LineupChange },
  at: TabletTime,
): OutboxEntry {
  return {
    kind: 'lineup',
    clientUuid: crypto.randomUUID(),
    matchId: change.matchId,
    sequence: 0,
    occurredAt: new Date(at.wall).toISOString(),
    lineup: change.lineup,
    pressedPerf: at.page,
    pressOrigin: at.origin,
    bout: change.bout,
    createdAt: at.wall,
    attempts: 0,
  };
}

/**
 * The server took the change (or had it: a resend is answered with the saved row). Its answer is
 * merged into the bout's kept line-ups and the queued row leaves, in ONE transaction: a read of who
 * is on lands wholly before or wholly after, never between (`readLineupUnion`). Nothing goes to
 * `synced`: it holds the sheet's entries only.
 *
 * The kept row takes the tap's local fields (`tappedAt`, `clientUuid`, `outboxId`; never posted)
 * only when the answer names this row's own pick. Another pick is another tablet's later tap that
 * won the turn (also the same member for another duel), or a pick whose member was deleted since
 * (the server keeps the number with no row): the next change is then a new turn. No duel is one
 * value: the API answers a relay row `duel: null`, a relay pick holds no key (slice 6b, B2a).
 */
export function keepSentLineup(entry: OutboxEntry, answer: LineupRow): Promise<void> {
  return db.transaction('rw', db.reads, db.outbox, async () => {
    const pick = entry.lineup;
    const own =
      pick !== undefined &&
      answer.position === pick.position &&
      answer.teamSlotId === pick.teamSlotId &&
      (answer.duel ?? null) === (pick.duel ?? null);
    const kept: KeptLineupRow = own
      ? { ...answer, tappedAt: entry.createdAt, clientUuid: entry.clientUuid, outboxId: entry.id }
      : answer;
    await keepLineups(entry.matchId, [kept]);
    await db.outbox.delete(entry.id!);
  });
}
