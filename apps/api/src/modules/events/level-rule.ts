/**
 * The level-at-time chains at the API's writes: the 400 of a format whose chains cannot be played.
 * The judgement is `levelChainsFault` (`@myclash/types/level-chains`), which the organiser's editor
 * asks too. Asked on a Tournament's merged format (`mergedSettings`) and on the format a club ruleset
 * holds (`validateMatchFormatDefaults`): a new Tournament copies that one unread.
 */
import { BadRequestException } from '@nestjs/common';
import {
  levelChainsFault,
  type LevelChainFault,
  type LevelChains,
} from '@myclash/types/level-chains';

const REFUSED: Record<LevelChainFault, string> = {
  ends_in_extra_time: 'The last step of a level bout must be a draw or sudden death.',
  level_step_never_played: 'No step can come after a draw or sudden death: it is never played.',
  level_bracket_draw: 'A bracket bout needs a winner: its level steps cannot record a draw.',
  level_pool_draw: 'This ruleset has no draws: a level bout must end with sudden death.',
};

/**
 * Throws 400, named by the fault, when a level-at-time chain of `format` cannot be played.
 * `poolDraws` false: nor may a Pool or a Swiss bout end level (`assertRulesetOffers`).
 */
export function assertLevelChainsPlayable(
  format: { levelAtTime?: LevelChains },
  poolDraws = true,
): void {
  const code = levelChainsFault(format.levelAtTime, poolDraws);
  if (code) throw new BadRequestException({ code, message: REFUSED[code] });
}
