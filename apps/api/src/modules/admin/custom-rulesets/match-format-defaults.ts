/**
 * The ONE check of a match format a ruleset stores as its own (operator rulings 59 and 141,
 * 2026-10-20/22): `match_format_defaults` on a club formula ruleset, `tf_config.matchFormat` on
 * TF_v1, its copies and the other built-ins. The editor sends only the fields the author changed, so a stored format is
 * PARTIAL and is stored raw; what it does not hold is read from the engine's defaults.
 *
 * A key the schema does not name is refused rather than dropped: a typo would be stored and never
 * read, and a legacy key (`firstToPoints`, `timeLimitSeconds`, `maxDoubles`) would override the
 * field the editor shows when a Tournament is seeded (`normalizeMatchFormatConfig`).
 */
import { BadRequestException } from '@nestjs/common';
import {
  MatchFormatConfigSchema,
  normalizeMatchFormatConfig,
  startWithoutPoolDraws,
  Wessex_League_Wins,
  wessexDefaultConfig,
} from '@myclash/rulesets';
import { deepMergeJson } from '../../../common/deep-merge';
import { inEngineWords } from '../../events/tournament-config';
import { assertLevelChainsPlayable } from '../../events/level-rule';
import { assertRulesetOffers } from '../../events/ruleset-offers';
import { assertSwapRulePlayable } from '../../events/swap-rule';

// Duels are set on the Tournament, never held by a club ruleset (slice 6 plan, call 21; ruling
// 1239): left out, a club format holding them answers the unknown-key 400 below.
const TOP_KEYS = Object.keys(MatchFormatConfigSchema.shape).filter((key) => key !== 'teamDuels');

/** The keys of each leaf that is itself an object. */
const INNER_KEYS: Record<string, string[]> = {
  timeLimitsSeconds: Object.keys(MatchFormatConfigSchema.shape.timeLimitsSeconds.unwrap().shape),
  bestOf: Object.keys(MatchFormatConfigSchema.shape.bestOf.unwrap().shape),
  levelAtTime: Object.keys(MatchFormatConfigSchema.shape.levelAtTime.unwrap().shape),
  venuesPerRound: Object.keys(MatchFormatConfigSchema.shape.venuesPerRound.unwrap().shape),
  teamSwap: Object.keys(MatchFormatConfigSchema.shape.teamSwap.unwrap().shape),
};

function unknownKeys(format: Record<string, unknown>): string[] {
  const unknown: string[] = [];
  for (const [key, value] of Object.entries(format)) {
    if (!TOP_KEYS.includes(key)) {
      unknown.push(key);
      continue;
    }
    const inner = INNER_KEYS[key];
    if (!inner || typeof value !== 'object' || value === null || Array.isArray(value)) continue;
    for (const innerKey of Object.keys(value)) {
      if (!inner.includes(innerKey)) unknown.push(`${key}.${innerKey}`);
    }
  }
  return unknown;
}

/**
 * The format to store: null for none, else the author's own keys as sent. A 400 otherwise, and for
 * a swap rule the rest of the format cannot play (a club ruleset serves team Tournaments too), or a
 * level-at-time chain that no bout can.
 */
export function validateMatchFormatDefaults(raw: unknown): Record<string, unknown> | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('A match format must be an object');
  }
  const format = raw as Record<string, unknown>;
  const unknown = unknownKeys(format);
  if (unknown.length > 0) {
    throw new BadRequestException(`Unknown match format setting: ${unknown.join(', ')}`);
  }
  const whole = inEngineWords(() => normalizeMatchFormatConfig(format));
  assertSwapRulePlayable(whole);
  assertLevelChainsPlayable(whole);
  return format;
}

/**
 * Refuses a club ruleset with no draws in its Pools whose own match format records one, judged on what
 * its new Tournaments would start from.
 */
export function assertStartsWithoutPoolDraws(format: Record<string, unknown> | null): void {
  const matchFormat = startWithoutPoolDraws(format ?? {});
  assertRulesetOffers({ hasPoolDraws: false, hasPerBout: true }, { matchFormat });
}

/**
 * The `tf_config` of a built-in other than TF v1 (operator ruling 139, 2026-10-22, on Points cap;
 * the Wessex League rulesets follow it): its own match format, which its new Tournaments start from,
 * and nothing else. Points cap's other keys (`pointValues`, `pointsCap`, `timeLimitSeconds`) would
 * change how it scores or override the match format, and TF v1's (`winBonus`, ...) mean nothing to
 * either: each is a 400. So is a draw in the Pools of the ruleset that has none, judged on what its
 * new Tournaments would start from.
 */
export function validateBuiltInFormatTfConfig(
  code: string,
  tfConfig: Record<string, unknown>,
): Record<string, unknown> {
  const { matchFormat, ...rest } = tfConfig;
  const other = Object.keys(rest);
  if (other.length > 0) {
    throw new BadRequestException(
      `This built-in keeps only a match format, not: ${other.join(', ')}`,
    );
  }
  if (matchFormat === undefined) return {};
  if (matchFormat === null) throw new BadRequestException('A match format must be an object');
  const own = { matchFormat: validateMatchFormatDefaults(matchFormat) };
  if (code === Wessex_League_Wins.code) {
    const start = deepMergeJson(wessexDefaultConfig(code), own) as Record<string, unknown>;
    assertRulesetOffers({ hasPoolDraws: false, hasPerBout: true }, start);
  }
  return own;
}
