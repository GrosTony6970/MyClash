/**
 * A team Tournament's swap rule (docs/HIERARCHY.md, Swap rule): the one refusal of a rule the rest
 * of the format cannot play, and the rule in force. Types and pure functions, on a subpath: it ships
 * to no page through the package root. The API asks the refusal after a settings merge (a team
 * Tournament only) and on every club ruleset's save; the screens before they send; the pad and
 * slice 4's TV take the rule from `ruleInForce`, never `matchFormat.teamSwap` raw (slice 3 plan,
 * calls 3, 4 and 8).
 */
import type { MatchFormatConfig } from '@myclash/rules/pad';

export type TeamSwapRule = NonNullable<MatchFormatConfig['teamSwap']>;

/** The keys of a format the checks read. A stored format may be partial: no unit is points. */
export type SwapFormat = Partial<Pick<MatchFormatConfig, 'teamSwap' | 'scoringUnit'>>;

/** Why a format's swap rule cannot be played. */
export interface SwapRuleRefusal {
  /** A points rule on a bout scored in venues (ruling 1288). */
  code: 'swap_points_with_venues';
}

/** Why `format`'s swap rule cannot be played with the rest of it; null when it can, or has none. */
export function swapRuleRefusal(format: SwapFormat): SwapRuleRefusal | null {
  if (format.teamSwap?.count === 'points' && format.scoringUnit === 'venues') {
    return { code: 'swap_points_with_venues' };
  }
  return null;
}

/** The rule a bout plays: `format`'s own, or null when it holds none or one the refusal names. */
export function ruleInForce(format: SwapFormat): TeamSwapRule | null {
  return format.teamSwap && !swapRuleRefusal(format) ? format.teamSwap : null;
}
