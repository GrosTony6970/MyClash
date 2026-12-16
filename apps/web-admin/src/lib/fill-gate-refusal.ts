import type { ApiFailure } from '@myclash/api-client';
import { refusalKey, type RefusalKeys } from './named-refusal';

/**
 * The fill's gates, in the reader's language (slice 10 Call 5). A fill, and a reseed (a fill too,
 * ruling 1391), is refused 409 while a Pool phase is not finished (`pools_not_finished`) or
 * before any Pool has a result (`no_pool_data`); the 409 names its reason in `details.reason`.
 * A seeding that cannot run yet is refused 400 with its `code`: by Swiss rank with no Swiss phase
 * (`swiss_phase_missing`) or before it is over (`swiss_not_finished`, its rounds in `details`), by
 * Pool rank with no Pool phase (`pool_rank_needs_pools`). The API's sentences are English, so both
 * clicks of the bracket page ask here first. Null for any other answer: the caller says its own.
 *
 * Literal keys, never composed: the i18n reverse sweep resolves a dotted string literal only.
 */
const FILL_GATES: RefusalKeys = {
  conflict: {
    pools_not_finished: 'organizer.bracket.autoPopulatePoolsNotFinished',
    no_pool_data: 'organizer.bracket.autoPopulateNoPoolData',
  },
  code: {
    swiss_phase_missing: 'organizer.bracket.autoPopulateSwissPhaseMissing',
    swiss_not_finished: 'organizer.bracket.autoPopulateSwissNotFinished',
    pool_rank_needs_pools: 'organizer.bracket.autoPopulatePoolRankNeedsPools',
    // A last round with levels (S2 part 3): its Lower seats fill the bracket, or ask Pool places.
    lower_seats_fill_bracket: 'organizer.bracket.autoPopulateLowerSeatsFillBracket',
    pool_place_with_lower_seats: 'organizer.bracket.autoPopulatePoolPlaceWithLowerSeats',
  },
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The rounds a `swiss_not_finished` refusal sends in `details`, each a whole number. */
function swissRounds(r: ApiFailure): Record<string, number> | undefined {
  const details = r.kind === 'http' ? r.details : null;
  const roundsCompleted = details?.['roundsCompleted'];
  const roundCount = details?.['roundCount'];
  return Number.isInteger(roundsCompleted) && Number.isInteger(roundCount)
    ? { roundsCompleted: roundsCompleted as number, roundCount: roundCount as number }
    : undefined;
}

export function fillGateRefusal(r: ApiFailure, t: Translate): string | null {
  const key = refusalKey(r, FILL_GATES);
  return key ? t(key, swissRounds(r)) : null;
}
