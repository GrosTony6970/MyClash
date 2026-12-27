/**
 * One press of the presentation: the table referee asks the server to put a step on the big screen
 * (rulings 1822, 1828).
 *
 * IT GOES NOW OR NOT AT ALL (ruling 1830). Nothing here writes the tablet's queue: a press sent late
 * would cover the scoreboard of a bout in play. So a press is no part of the bout's record, and the
 * table presses again. The press names the step it wants: sent twice, it changes nothing.
 *
 * Through `padRequest`, so the offline drill answers it as a dead network does.
 */
import { failureCode, type ApiResult } from '@myclash/api-client';
import type { PresentationStep } from '@myclash/types/presentation';
import { padRequest } from '../offline/drill-request';
import { classifySyncFailure } from '../offline/failure-kind';

/** How long the table waits for the server before the pad says that there is no network. */
export const PRESS_ANSWER_MS = 5_000;

export type PressRefusal =
  /** No network, or no answer in time. */
  | 'offline'
  /** The bout started, or it is locked: its presentation is over. */
  | 'started'
  /** The Tournament's setting leaves this bout out now, or a side of it is not known any more. */
  | 'not_offered'
  | 'failed';

export type PressAnswer =
  { ok: true; step: PresentationStep | null } | { ok: false; reason: PressRefusal };

/** The API's own codes (`presentation-step.service.ts`), each a 409. */
const REFUSED: Record<string, PressRefusal> = {
  presentation_not_waiting: 'started',
  presentation_not_offered: 'not_offered',
  presentation_side_missing: 'not_offered',
};

function refusalOf(answer: Exclude<ApiResult<unknown>, { ok: true }>): PressRefusal {
  if (answer.kind === 'network' || answer.kind === 'aborted') return 'offline';
  const code = failureCode(answer);
  if (classifySyncFailure(answer.status, { code }) === 'offline') return 'offline';
  return REFUSED[code ?? ''] ?? 'failed';
}

/** `step` is the one the table wants on the screen; null is "Stop", back to the scoreboard. */
export async function pressStep(
  apiUrl: string,
  matchId: string,
  step: PresentationStep | null,
): Promise<PressAnswer> {
  const request = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Beside the signal, not by it alone: the renewal of a login (`fetchRenewingLogin`) takes none.
  const noAnswer = new Promise<PressAnswer>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, reason: 'offline' });
      request.abort();
    }, PRESS_ANSWER_MS);
  });
  const answer = padRequest(apiUrl, `/api/v1/matches/${matchId}/presentation-step`, {
    method: 'POST',
    body: { step },
    signal: request.signal,
  }).then((result): PressAnswer =>
    result.ok ? { ok: true, step } : { ok: false, reason: refusalOf(result) },
  );
  return Promise.race([answer, noAnswer]).finally(() => clearTimeout(timer));
}
