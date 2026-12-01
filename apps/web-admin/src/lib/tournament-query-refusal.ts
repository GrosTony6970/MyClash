import { failureMessage, type ApiFailure } from '@myclash/api-client';
import { QUERY_REFUSAL_CODES as CODE } from '@myclash/types/tournament-query-refusals';
import { refusalKey, type RefusalKeys } from './named-refusal';

/**
 * The i18n keys of the four refusals of the Tournament query panel, by the `code` the API names
 * (`apps/api/src/modules/tournament-query/tournament-query.refusals.ts`, ruling 1142). Any status
 * carries one: the missing AI provider is a 404, the rest are 400s.
 *
 * Literal keys, never composed: the i18n reverse sweep resolves a dotted string literal only.
 */
const QUERY_REFUSALS: RefusalKeys = {
  code: {
    [CODE.questionTooLong]: 'organizer.tournamentQuery.refusals.questionTooLong',
    [CODE.rateLimitReached]: 'organizer.tournamentQuery.refusals.rateLimitReached',
    [CODE.noAiProvider]: 'organizer.tournamentQuery.refusals.noAiProvider',
    [CODE.rateLimitRange]: 'organizer.tournamentQuery.refusals.rateLimitRange',
  },
};

/**
 * The sentence for a refused question or a refused save of the panel's settings, in the screen's
 * language. A code this map does not know falls back to the usual message: the API's `detail`.
 */
export function queryFailureMessage(
  failure: ApiFailure,
  t: (key: string) => string,
  fallback: string,
): string | null {
  const key = refusalKey(failure, QUERY_REFUSALS);
  return key ? t(key) : failureMessage(failure, t, fallback);
}
