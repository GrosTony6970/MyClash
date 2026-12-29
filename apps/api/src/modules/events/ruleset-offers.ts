/**
 * What a ruleset does not offer, at the API's writes: the 400 of a Tournament's settings that hold
 * it. What each ruleset offers is its own metadata, carried by its grammar (`resolveRulesetGrammar`),
 * which the organiser's screens read too. Asked on the settings a write leaves: the create, the
 * settings save and every move of the pair (`nextOfMove`), and on the match format a platform admin
 * gives a built-in.
 */
import { BadRequestException } from '@nestjs/common';
import { parseMatchFormatConfig } from '@myclash/rulesets';
import { doublesMayDraw } from '@myclash/types/level-chains';
import { assertLevelChainsPlayable } from './level-rule';
import type { ResolvedRulesetGrammar } from './ruleset-row-projection';
import { inEngineWords } from './tournament-config';

export type RulesetOffers = Pick<ResolvedRulesetGrammar, 'hasPoolDraws' | 'hasPerBout'>;

/**
 * Throws 400 when `settings` record a draw in a Pool or a Swiss round and the ruleset has none: a
 * "draw" level step (`level_pool_draw`), or a doubles limit whose result may be one
 * (`doubles_pool_draw`). A format the settings leave out is read as the engine plays it.
 */
export function assertRulesetOffers(
  offers: RulesetOffers,
  settings: Record<string, unknown>,
): void {
  if (offers.hasPoolDraws) return;
  const format = inEngineWords(() => parseMatchFormatConfig(settings['matchFormat'] ?? {}));
  assertLevelChainsPlayable(format, false);
  if (doublesMayDraw(format.maxDoubleHitOutcome)) {
    throw new BadRequestException({
      code: 'doubles_pool_draw',
      message: 'This ruleset has no draws: reaching the doubles limit is a loss for both.',
    });
  }
}
