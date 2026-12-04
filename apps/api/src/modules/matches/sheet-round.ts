/**
 * The round a sheet row (an Exchange or a card) belongs to: the one owner of the rule, read by the
 * score (`penaltiesInRound` and the round filters of `ScoringService`), by "who scored"
 * (`priced-sheets.ts`), and by an edited hit's replacement, which stays in its round
 * (`matches.service.ts`, `replacementExchange`).
 *
 * A card carries the round it was given in (migration 0191), the way an Exchange does. `?? 1`: a
 * row written before the column existed reads as round 1, which is where a single-round match's
 * rows belong anyway.
 */
export const roundOf = (row: Record<string, unknown>): number =>
  (row['round_number'] as number | null) ?? 1;
