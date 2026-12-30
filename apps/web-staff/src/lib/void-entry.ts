import { failureCode, type ApiResult } from '@myclash/api-client';
import { createTranslator } from '@myclash/i18n/runtime';
import { words } from '@myclash/i18n/words/clear-last-reason';
import { ALREADY_VOIDED_CODE } from '@myclash/types/already-voided';
import type { SheetKind } from '../offline/db';
import { padRequest } from '../offline/drill-request';

/**
 * Saved on the hit or the card, and on the request for review when the Event
 * is over. The reviewer may read either language, so it is one sentence in
 * both, French first, as a notice is (ruling 258). Not the referee's language:
 * `t` is, and a page loads the words of that one alone (`i18n/pad-words.ts`). So
 * this sentence is a file of its own, `scoring.corrections.clearLastReason` in
 * both (`packages/i18n/scripts/write-words.mjs`).
 */
const said = createTranslator(words);
const CLEAR_LAST_REASON = [said('fr'), said('en')].join(' / ');

/** One entry the server holds, voided by the route of its kind. */
export interface ServerEntry {
  kind: SheetKind;
  id: string;
}

const VOID_PATH: Record<ServerEntry['kind'], (id: string) => string> = {
  exchange: (id) => `/api/v1/exchanges/${id}/void`,
  penalty: (id) => `/api/v1/match-penalties/${id}/void`,
  correction: (id) => `/api/v1/match-score-corrections/${id}/void`,
  protest: (id) => `/api/v1/match-protests/${id}/void`,
};

/**
 * The one request that voids an entry for the pad's undo, with its fixed reason.
 *
 * The race is another undo (another tablet's, or this one's earlier void whose answer was lost)
 * that voids the entry between the pad's read of it and this request. The entry is voided, as the
 * referee asked: that answer is a void that landed, not a refusal. An EDIT from another device voids
 * the hit too, and puts another in its place: the same answer, and the list read after it shows the
 * new hit, which the referee can undo.
 */
export async function askVoid(
  apiUrl: string,
  entry: ServerEntry,
  signal?: AbortSignal,
): Promise<ApiResult<{ pendingReview?: boolean } | null>> {
  const result = await padRequest<{ pendingReview?: boolean } | null>(
    apiUrl,
    VOID_PATH[entry.kind](entry.id),
    {
      method: 'PATCH',
      // A correction's void takes no reason: the public reads its table.
      ...(entry.kind !== 'correction' && { body: { reason: CLEAR_LAST_REASON } }),
      signal,
    },
  );
  const voidedAlready = !result.ok && failureCode(result) === ALREADY_VOIDED_CODE;
  return voidedAlready ? { ok: true, data: null } : result;
}
