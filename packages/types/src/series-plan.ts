/**
 * The plan of one bout's series, for the pad and every screen that draws it (slice 6b, call 30).
 *
 * Root module: the rules code it reaches already ships through `@myclash/rules/pad`.
 */
import {
  bestOfPlan,
  seriesPlan,
  type MatchFormatConfig,
  type PhaseType,
  type SeriesPlan,
} from '@myclash/rules/pad';

export { chainAllowsLevelEnd, runsRounds } from '@myclash/rules/pad';
export type { SeriesPlan } from '@myclash/rules/pad';

/**
 * A bout's plan from two sources. A format that holds duels gives the series of its phase: the
 * bout's own copy of the format, which the server scores the bout with. Any other bout keeps the
 * best-of count of its summary, not the format's: the pad's format may be the Tournament's last
 * read or the defaults, while the count is the bout's own, so a tablet with no rules still runs
 * a best-of-3 as three rounds. A duel format with no phase known (a bout whose summary did not
 * land, call 45) fights every duel of the largest count and opens no extra duel: `seriesPlan`
 * would read the bracket's plan there, and stop a Pool bout early. The server decides.
 *
 * Each bout field is required: a caller whose own object names the label otherwise (a summary's
 * `matchLabel`) maps it, so a Final is never read as the bracket.
 */
export function boutPlanOf(
  bout: { bestOf: number | null; phaseType: PhaseType | null; matchNumberLabel: string | null },
  format: MatchFormatConfig | null | undefined,
): SeriesPlan {
  const duels = format?.teamDuels;
  if (!format || !duels) return bestOfPlan(bout.bestOf ?? 1);
  if (bout.phaseType === null) {
    return { rounds: mostDuelsOf(duels), fightAll: true, extra: false, duels: true };
  }
  return seriesPlan({ phaseType: bout.phaseType, matchNumberLabel: bout.matchNumberLabel }, format);
}

/**
 * The most duels of a phase of a series: what a bout of no known phase fights, the length the
 * organiser plans for, and the seats a team may need (slice 6 plan, Q2). The one owner.
 */
export function mostDuelsOf(
  duels: Record<'pool' | 'bracket' | 'finals', { readonly count: number }>,
): number {
  return Math.max(duels.pool.count, duels.bracket.count, duels.finals.count);
}
