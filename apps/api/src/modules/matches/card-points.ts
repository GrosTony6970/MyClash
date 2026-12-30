import type { Match as RulesetMatch } from '@myclash/rulesets';
import { sideKey } from '@myclash/types/side-key';

/**
 * What a set of cards, or of score corrections read as score rows (`score-rows.ts`), gives each side
 * of a bout: the one owner, read by the score (`pointsBesideHits`) and by "who scored" (its "from
 * cards" and "from corrections" lines).
 *
 * A card names a Fighter or a team (ADR-022): it is placed by the side key of its Registration or
 * team column, never by its Registration alone. Every card given counts: leaving out a voided card
 * is the caller's read, as is picking a round's cards (`penaltiesInRound`).
 */
export function cardPoints(
  match: Pick<RulesetMatch, 'redSideId' | 'blueSideId'>,
  penaltyRows: Record<string, unknown>[],
): { red: number; blue: number } {
  let red = 0;
  let blue = 0;
  for (const row of penaltyRows) {
    const delta = (row['score_delta'] as number | null) ?? 0;
    const side = sideKey(row['registration_id'] as string | null, row['team_id'] as string | null);
    if (side === match.redSideId) red += delta;
    if (side === match.blueSideId) blue += delta;
  }
  return { red, blue };
}
