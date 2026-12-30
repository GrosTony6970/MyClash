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
import { correctionBody, type NewCorrection } from '../offline/correction-queue';
import { padRequest } from '../offline/drill-request';
import { sideFields } from '../offline/queued-side';
import { serverNextSequence } from './sequence-seed';
import { isVerdict } from './settle-undone';
import { recordHolds } from './winner-decision';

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
  // The doubles limit set the scores to zero, and a correction with them (`doublesLimitWipes`).
  if (WIPED.includes(args.endReason ?? '')) return shut('scoring.scoreCorrection.wiped');
  if (!args.online) return shut('scoring.scoreCorrection.endedOffline');
  // Sent past a hit that waits, it would be judged on a sheet that is not whole.
  if (args.boutWaits) return shut('scoring.scoreCorrection.endedWaits');
  return { open: true, ended: true };
}
const shut = (why: string): CorrectionDoor => ({ open: false, why });
const WIPED = ['max_doubles', 'max_doubles_draw'];

type Correction = Pick<NewCorrection, 'matchId' | 'side' | 'points' | 'sequence' | 'clockTimeMs'>;
interface Press {
  clientUuid: string;
  occurredAt: string;
}

/**
 * The last correction of each bout whose answer never came: the server may hold it. Kept here, not in
 * the panel, which goes away with its drawer, or with the network. A reload of the page loses it and
 * reads the bout again.
 */
const unanswered = new Map<string, { press: Press; correction: Correction }>();

/**
 * The press on a bout that has ended. While an earlier one has no answer, the server's list is read
 * first. It is there: it is sent again, which scores the bout as the first send had to, and nothing
 * new is added (`landed`). It is not: this press takes its id, so that only one of the two can land.
 */
export async function correctEnded(
  apiUrl: string,
  correction: Correction,
): Promise<ApiResult<unknown> | 'landed'> {
  const { matchId } = correction;
  const held = unanswered.get(matchId);
  if (held) {
    const list = await padRequest<Array<{ client_uuid: string }>>(
      apiUrl,
      `/api/v1/matches/${matchId}/score-corrections`,
    );
    if (!list.ok) return list;
    if (list.data.some((row) => row.client_uuid === held.press.clientUuid)) {
      const again = await sendCorrection(apiUrl, held.correction, held.press);
      if (!again.ok) return again;
      unanswered.delete(matchId);
      return 'landed';
    }
  }
  const press = held?.press ?? {
    clientUuid: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
  };
  const result = await sendCorrection(apiUrl, correction, press);
  if (result.ok || isVerdict(result)) unanswered.delete(matchId);
  else unanswered.set(matchId, { press, correction });
  return result;
}

/**
 * A correction of a bout that has ended, sent at once. `clientUuid` and `occurredAt` are the press's
 * own: pressed again after an answer was lost, the server finds the row it saved and adds nothing.
 * A number another tablet took meanwhile is read again and the row sent once more, as the queue does.
 */
export async function sendCorrection(
  apiUrl: string,
  correction: Correction,
  press: Press,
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
