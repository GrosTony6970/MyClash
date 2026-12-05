/**
 * The swap rule at the API's writes (slice 3 plan, calls 3, 6 and 8; rulings 1231, 1286, 1288): the
 * 400 of a rule the rest of the format cannot play, and the settings a fork of a Tournament stores.
 *
 * The refusal itself is `swapRuleRefusal` (`@myclash/types/team-swap`), the screens' own test. It
 * is asked for a team Tournament's settings write (`mergedSettings`) and for every club ruleset's
 * format (`validateMatchFormatDefaults`, the fork): a club ruleset serves both kinds. An individual
 * Tournament is never asked: its screens hide the rule, so it could never be removed.
 */
import { BadRequestException } from '@nestjs/common';
import { swapRuleRefusal, type SwapFormat, type SwapRuleRefusal } from '@myclash/types/team-swap';

const REFUSED: Record<SwapRuleRefusal['code'], string> = {
  swap_points_with_venues: 'A swap rule that counts points cannot be used with venues scoring.',
  swap_with_duels: 'A swap rule cannot be used with a series of duels.',
  survivor_with_best_of: 'Each team on its own cannot be used with best-of above 1 in any phase.',
  survivor_with_venues: 'Each team on its own cannot be used with venues scoring.',
  survivor_counting_down: 'Each team on its own cannot be used with a score that counts down.',
};

/** Throws 400, named by the refusal's code, when `format`'s swap rule cannot be played. */
export function assertSwapRulePlayable(format: SwapFormat): void {
  const refusal = swapRuleRefusal(format);
  if (!refusal) return;
  throw new BadRequestException({ code: refusal.code, message: REFUSED[refusal.code] });
}

/**
 * `value` when it is a JSON object, else an empty one. Shared with `ruleset-move-config.ts`, which
 * imports this file.
 */
export const objectOr = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

/**
 * The `tf_config` a fork of a Tournament's built-in pair stores: the Tournament's settings, raw,
 * minus a swap rule a club ruleset may not hold. An individual Tournament may legally hold one
 * (call 8), so the fork leaves it out rather than refuse "Customise this format" for good; the
 * refusal's code goes to the fork's audit. Duels too: a club ruleset never holds them (slice 6
 * plan, call 21), so the fork leaves them out and says so.
 */
export function forkSettingsOf(stored: unknown): {
  tfConfig: Record<string, unknown>;
  swapRuleLeftOut: SwapRuleRefusal['code'] | null;
  duelsLeftOut: boolean;
} {
  const settings = objectOr(stored);
  const format = objectOr(settings['matchFormat']);
  const refusal = swapRuleRefusal(format as SwapFormat);
  const duelsLeftOut = 'teamDuels' in format;
  if (!refusal && !duelsLeftOut) return { tfConfig: settings, swapRuleLeftOut: null, duelsLeftOut };
  const kept = { ...format };
  if (refusal) delete kept['teamSwap'];
  delete kept['teamDuels'];
  const tfConfig = { ...settings, matchFormat: kept };
  return { tfConfig, swapRuleLeftOut: refusal?.code ?? null, duelsLeftOut };
}
