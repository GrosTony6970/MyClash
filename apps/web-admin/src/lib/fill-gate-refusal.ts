import type { ApiFailure } from '@myclash/api-client';
import { conflictReason } from './named-refusal';

/**
 * The fill's Pools gate, in the reader's language (slice 10 Call 5). A fill, and a reseed (a fill
 * too, ruling 1391), is refused 409 while a Pool phase is not finished (`pools_not_finished`) or
 * before any Pool has a result (`no_pool_data`); the 409 names its reason in `details.reason`.
 * The API's sentence is English, so both clicks of the bracket page ask here first. Null for any
 * other answer: the caller says its own.
 *
 * Literal keys, never composed: the i18n reverse sweep resolves a dotted string literal only.
 */
export function fillGateRefusal(r: ApiFailure, t: (key: string) => string): string | null {
  switch (conflictReason(r)) {
    case 'pools_not_finished':
      return t('organizer.bracket.autoPopulatePoolsNotFinished');
    case 'no_pool_data':
      return t('organizer.bracket.autoPopulateNoPoolData');
    default:
      return null;
  }
}
