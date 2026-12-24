import type { ApiFailure } from '@myclash/api-client';
import { refusalKey } from './named-refusal';

type Translate = (key: string, values?: Record<string, string | number>) => string;

const ABOVE_ENTRANTS = 'organizer.bracketPage.refusal.aboveEntrants';
const BYES_MEET = 'organizer.bracketPage.refusal.byesMeet';
const NEEDS_TWO = 'organizer.bracketPage.refusal.needsTwo';
const BELOW_ENTRANTS = 'organizer.bracketPage.refusal.belowEntrants';

/** Each sentence's placeholders, by the name of the 400's field that holds the number. */
const NUMBERS = {
  [ABOVE_ENTRANTS]: { count: 'entrantsIn', qualify: 'qualifyCount' },
  [BYES_MEET]: { size: 'bracketSize', count: 'fighterCount', largest: 'largestSize' },
  [NEEDS_TWO]: { count: 'fighterCount' },
  [BELOW_ENTRANTS]: { size: 'bracketSize', count: 'fighterCount' },
} as const;

/**
 * Generate's refusals of a bracket that does not fit the field (ruling 1373, Call 9): a qualify
 * count above the entrants still in (`bracket_above_entrants`), a bracket size where two byes
 * would meet in the first round (`bracket_byes_meet`), fewer than two to seat
 * (`bracket_needs_two`), and a size below the entrants (`bracket_below_entrants`). The API's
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
