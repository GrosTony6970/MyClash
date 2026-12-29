import type { ApiFailure } from '@myclash/api-client';
import { refusalKey } from './named-refusal';

type Translate = (key: string, values?: Record<string, string | number>) => string;

const ABOVE_ENTRANTS = 'organizer.bracketPage.refusal.aboveEntrants';
const BYES_MEET = 'organizer.bracketPage.refusal.byesMeet';
const NEEDS_TWO = 'organizer.bracketPage.refusal.needsTwo';
const BELOW_ENTRANTS = 'organizer.bracketPage.refusal.belowEntrants';
const DOUBLE_NOT_FULL = 'organizer.bracketPage.refusal.doubleNotFull';
const SECOND_CHANCE_SMALL = 'organizer.bracketPage.refusal.secondChanceSmall';
const TOO_BIG = 'organizer.bracketPage.refusal.tooBig';

/** Each sentence's placeholders, by the name of the 400's field that holds the number. */
const NUMBERS = {
  [ABOVE_ENTRANTS]: { count: 'entrantsIn', qualify: 'qualifyCount' },
  [BYES_MEET]: { size: 'bracketSize', count: 'fighterCount', largest: 'largestSize' },
  [NEEDS_TWO]: { count: 'fighterCount' },
  [BELOW_ENTRANTS]: { size: 'bracketSize', count: 'fighterCount' },
  [DOUBLE_NOT_FULL]: { size: 'bracketSize', count: 'fighterCount' },
  [SECOND_CHANCE_SMALL]: { least: 'least', field: 'field' },
  [TOO_BIG]: { size: 'bracketSize', largest: 'largestSize' },
} as const;

/**
 * Generate's refusals of a bracket that does not fit the field (ruling 1373, Call 9): a qualify
 * count above the entrants still in (`bracket_above_entrants`), a bracket size where two byes
 * would meet in the first round (`bracket_byes_meet`), fewer than two to seat
 * (`bracket_needs_two`), a size below the entrants (`bracket_below_entrants`), and what the
 * generator itself cannot build (`BracketDoesNotFit`). The API's
 * sentence is English, so the bracket page and the assistant's Apply ask here first
 * (`discard-refusal.ts`). The numbers are the 400's own, from its `details`: the server's count at Generate wins (Race 3). Null for any
 * other answer, and for a 400 missing a whole number: the API's own sentence then stays.
 */
export function bracketSizeRefusal(r: ApiFailure, t: Translate): string | null {
  if (r.kind !== 'http' || r.status !== 400) return null;
  const key = refusalKey(r, {
    code: {
      bracket_above_entrants: ABOVE_ENTRANTS,
      bracket_byes_meet: BYES_MEET,
      bracket_needs_two: NEEDS_TWO,
      bracket_below_entrants: BELOW_ENTRANTS,
      bracket_double_not_full: DOUBLE_NOT_FULL,
      bracket_second_chance_small: SECOND_CHANCE_SMALL,
      bracket_too_big: TOO_BIG,
    },
  }) as keyof typeof NUMBERS | undefined;
  if (!key) return null;
  const values: Record<string, number> = {};
  for (const [placeholder, field] of Object.entries(NUMBERS[key])) {
    const value = r.details?.[field];
    if (!Number.isInteger(value)) return null;
    values[placeholder] = value as number;
  }
  return t(key, values);
}
