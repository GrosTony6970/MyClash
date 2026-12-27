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
import { failureCode, type ApiFailure } from '@myclash/api-client';
import type { PresentationStep } from '@myclash/types/presentation';
import { padRequest } from '../offline/drill-request';

/** How long the table waits before the pad says that the server did not answer. */
export const PRESS_ANSWER_MS = 5_000;

export type PressRefusal =
  /**
   * No network, a server fault, or nothing in time. The press can have arrived all the same, so the
   * pad does not know what the big screen shows. The next press puts that right.
   */
  | { reason: 'no_answer' }
  /** The bout started, or it is locked: its presentation is over. */
  | { reason: 'started' }
  /**
   * The Tournament's setting leaves this bout out now, a side of it is not known any more, or its Event
   * is over.
   */
  | { reason: 'not_offered' }
  /** Any other refusal: the pad has its words (`refusalMessage`). */
  | { reason: 'refused'; failure: ApiFailure };

export type PressAnswer =
  { ok: true; step: PresentationStep | null } | ({ ok: false } & PressRefusal);

/** The API's own codes: of `presentation-step.service.ts`, then of an Event that is over. */
const REFUSED: Record<string, 'started' | 'not_offered'> = {
  presentation_not_waiting: 'started',
  presentation_not_offered: 'not_offered',
  presentation_side_missing: 'not_offered',
  event_results_frozen: 'not_offered',
  event_archived: 'not_offered',
};

function refusalOf(failure: ApiFailure): PressRefusal {
  const code = failureCode(failure);
  // The one 5xx that is a refusal: read-only mode is on (ruling 335).
  if (code !== 'read_only_mode' && !('status' in failure && failure.status < 500)) {
    return { reason: 'no_answer' };
  }
  const known = REFUSED[code ?? ''];
  return known ? { reason: known } : { reason: 'refused', failure };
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
      resolve({ ok: false, reason: 'no_answer' });
      request.abort();
    }, PRESS_ANSWER_MS);
  });
  const answer = padRequest(apiUrl, `/api/v1/matches/${matchId}/presentation-step`, {
    method: 'POST',
    body: { step },
    signal: request.signal,
  }).then((result): PressAnswer =>
    result.ok ? { ok: true, step } : { ok: false, ...refusalOf(result) },
  );
  return Promise.race([answer, noAnswer]).finally(() => clearTimeout(timer));
}
