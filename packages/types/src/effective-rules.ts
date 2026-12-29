/**
 * effective-rules.ts — the rules a Tournament plays under, as its settings screens show them
 *
 * The API answers them on `GET /tournaments/:id` (`effectiveRules`) and the screens read them, so
 * no screen holds a default of its own (operator rulings 43 and 46, 2026-10-20). This type is that
 * answer's contract: the API builds it, the screens and their fixtures are checked against it.
 */

import type { MatchFormatConfig } from '@myclash/rules/pad';
import type { TournamentLockConfig, TournamentScoringConfig } from './scoring-config';

/** The coded engine's own settings (TF_v1 or a fork of it), as the engine applies them. */
export interface EffectiveTfRules {
  winBonus: number;
  targetValues: { deepTarget: number; shallowTarget: number };
}

/** The settings a Tournament on a ruleset starts from: its ruleset's seed at the pinned version. */
export interface RulesStart {
  /**
   * As the engine applies it, except the direction: the one the Tournament stores, which the
   * screens edit (a venues bout plays it as count-up, `formatInForce`).
   */
  matchFormat: MatchFormatConfig;
  /** Null for a ruleset whose engine is not TF_v1's (`isCodedRuleset`). */
  tf: EffectiveTfRules | null;
  scoring: TournamentScoringConfig;
  /** The Pools are ranked per bout fought, so Pools of different sizes compare. */
  comparePerBout: boolean;
}

export interface EffectiveRules extends RulesStart {
  lock: TournamentLockConfig;
  /**
   * What the "Modified" badge and Reset compare with (operator ruling 51). Null when the seed could
   * not be read or the engine refuses it: the screens then show no badge and no Reset.
   */
  start: RulesStart | null;
}

/** The three built-in Wessex League rulesets: one engine and one shape of settings. */
export const WESSEX_RULESET_CODES = [
  'Wessex_League',
  'Wessex_League_Doubles',
  'Wessex_League_Wins',
] as const;

export function isWessexRuleset(code: string | null | undefined): boolean {
  return (WESSEX_RULESET_CODES as readonly unknown[]).includes(code);
}

/**
 * A ruleset whose maths is CODE: TF_v1 itself, or a `base_code` fork of it ("Customise this
 * format"). Such a ruleset owns `winBonus` and the target values. The ONE
 * owner of the predicate, for the API's `effectiveRules` and the admin screens.
 */
export function isCodedRuleset(code: string | null | undefined, baseCode?: string | null): boolean {
  return code === 'TF_v1' || baseCode === 'TF_v1';
}
