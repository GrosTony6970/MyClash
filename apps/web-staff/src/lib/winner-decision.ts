/**
 * "Decide the winner" (rulings 2055, 2056): when the drawer takes the head referee's decision, and
 * what must happen before it is sent. Out of the component: web-staff has no React test setup.
 *
 * It needs the network. The decision ends the bout on the score the SERVER has, and nothing moves
 * that score after it: a hit still on the tablet would be saved and never counted. So the queue is
 * sent first, and while a row that holds the bout still waits, or is in Review, nothing is sent. Nor
 * while the server was not asked yet for an entry the undo took back: once the bout has ended, it
 * would keep that entry in the score.
 *
 * The race left open: a hit of ANOTHER tablet arrives after the decision. The server saves it, and
 * the score and the winner stay as decided.
 */
import { givenUp } from '@myclash/types/was-fought';
import { db, holdsItsBout } from '../offline/db';
import type { SyncEngine } from '../offline/sync';
import type { QueuedSide } from '../offline/queued-side';
import { forfeitBody } from './forfeit-body';

/** An override: a result somebody decided or corrected by hand. */
export const isDecided = (endReason: string | null | undefined): boolean =>
  endReason === 'override';

/** A forfeit, a black card or an override gave the result: the score is the record's, not the sheet's. */
export const recordHolds = (endReason: string | null): boolean =>
  givenUp(endReason) || isDecided(endReason);

/** Why "Decide the winner" is shut, as a key of the words; null when it is open. */
export function decisionShut(args: {
  /** The bout's status as the pad shows it (`boutStatusOnPad`). */
  boutStatus: string;
  /** `matches.end_reason`, from the server. */
  endReason: string | null;
  eventOver: boolean;
  online: boolean;
}): string | null {
  if (args.eventOver) return 'scoring.corrections.eventOver';
  if (args.boutStatus === 'scheduled') return 'scoring.decision.notStarted';
  if (args.boutStatus === 'voided') return 'pad.corrections.alreadyClosed';
  if (recordHolds(args.endReason)) return 'scoring.decision.recordHolds';
  return args.online ? null : 'scoring.decision.offline';
}

/** The body: the side that loses, as every record names it, the reason, and no score. */
export const decisionBody = (loser: QueuedSide, reason: string) =>
  forfeitBody({
    side: loser,
    reason: 'referee_decision',
    canContinue: false,
    question: { ask: false, unconfirmed: false },
    note: reason,
  });

/** Sends the queue, then `send`, unless a row that holds this bout is left: `waits`, nothing sent. */
export async function decideWhenSent<T>(
  matchId: string,
  engine: Pick<SyncEngine, 'drain'> | null | undefined,
  send: () => Promise<T>,
): Promise<T | 'waits'> {
  await engine?.drain();
  // One read: a row that the server refuses moves from one store to the other.
  const { rows, undone } = await db.transaction(
    'r',
    db.outbox,
    db.rejected,
    db.undone,
    async () => ({
      rows: [
        ...(await db.outbox.where('matchId').equals(matchId).toArray()),
        ...(await db.rejected.where('matchId').equals(matchId).toArray()),
      ],
      undone: await db.undone.filter((entry) => entry.matchId === matchId).count(),
    }),
  );
  return undone > 0 || rows.some((row) => holdsItsBout(row)) ? 'waits' : send();
}
