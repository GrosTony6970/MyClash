/**
 * "Correct the score" (ruling 2054): when the drawer takes a correction, and how one of a bout that
 * has ended is sent. Pure, or out of the component: web-staff has no React test setup.
 *
 * While the bout is open a correction goes through the queue, network or not, as a hit does. Once it
 * has ended it goes straight to the server and the drawer waits for the answer: it can change the
 * winner, and the server can refuse it (a later bout was already fought), which must be read there
 * and then, not in Review an hour later.
 */
import { failureCode, type ApiResult } from '@myclash/api-client';
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { givenUp } from '@myclash/types/was-fought';
import { correctionBody, type NewCorrection } from '../offline/correction-queue';
import { padRequest } from '../offline/drill-request';
import { sideFields } from '../offline/queued-side';
import { serverNextSequence } from './sequence-seed';

/** Open (and does it wait for the server?), or shut and why: a key of the words. */
export type CorrectionDoor = { open: true; ended: boolean } | { open: false; why: string };

export interface CorrectionDoorArgs {
  /** The bout's status as the pad shows it (`boutStatusOnPad`). */
  boutStatus: string;
  /** `matches.end_reason`, from the server. */
  endReason: string | null;
  eventOver: boolean;
  /** A round is over and the next is not started. */
  awaitingStart: boolean;
  duels: boolean;
  online: boolean;
  /** The tablet holds a row of this bout, waiting or in Review (`boutWaits`). */
  boutWaits: boolean;
}

/** A forfeit, a black card or an override gave the result: the score is the record's, not the sheet's. */
const recordHolds = (endReason: string | null) => givenUp(endReason) || endReason === 'override';

export function correctionDoor(args: CorrectionDoorArgs): CorrectionDoor {
  const { boutStatus } = args;
  if (args.eventOver) return shut('scoring.corrections.eventOver');
  if (boutStatus === 'scheduled') return shut('scoring.scoreCorrection.notStarted');
  if (boutStatus === 'voided') return shut('pad.corrections.alreadyClosed');
  if (boutStatus !== 'completed') {
    // The points of a closed round are banked: the server refuses one between two rounds.
    if (!args.awaitingStart) return { open: true, ended: false };
    return shut(
      args.duels ? 'scoring.rounds.startNextDuelFirst' : 'scoring.rounds.startNextRoundFirst',
    );
  }
  if (recordHolds(args.endReason)) return shut('scoring.scoreCorrection.recordHolds');
  if (!args.online) return shut('scoring.scoreCorrection.endedOffline');
  // Sent past a hit that waits, it would be judged on a sheet that is not whole.
  if (args.boutWaits) return shut('scoring.scoreCorrection.endedWaits');
  return { open: true, ended: true };
}
const shut = (why: string): CorrectionDoor => ({ open: false, why });

/**
 * A correction of a bout that has ended, sent at once. `clientUuid` and `occurredAt` are the press's
 * own: pressed again after an answer was lost, the server finds the row it saved and adds nothing.
 * A number another tablet took meanwhile is read again and the row sent once more, as the queue does.
 */
export async function sendCorrection(
  apiUrl: string,
  correction: Pick<NewCorrection, 'matchId' | 'side' | 'points' | 'sequence' | 'clockTimeMs'>,
  press: { clientUuid: string; occurredAt: string },
): Promise<ApiResult<unknown>> {
  const { matchId, side, points, clockTimeMs } = correction;
  const entry = { ...press, ...sideFields(side), points, clockTimeMs };
  const send = (sequence: number) =>
    padRequest<unknown>(apiUrl, `/api/v1/matches/${matchId}/score-corrections`, {
      method: 'POST',
      body: correctionBody(entry, sequence, new Date().toISOString()),
    });
  const first = await send(correction.sequence);
  if (first.ok || failureCode(first) !== SEQUENCE_TAKEN_CODE) return first;
  const next = await serverNextSequence(apiUrl, matchId, new AbortController().signal);
  return next === null ? first : send(next);
}
