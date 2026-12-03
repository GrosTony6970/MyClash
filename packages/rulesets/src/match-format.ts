import { z } from 'zod';
import {
  applyScoringDirection,
  computeMatchFormatScore,
  displayClockMs,
  EDITION_2026_04,
  EDITION_2026_10,
  effectiveTimeLimitSeconds,
  evaluateRound,
  getEffectiveBestOf,
  getEffectiveMatchTimeLimitSeconds,
  getEffectiveMaxDoubles,
  getPointCapWinnerSideId,
  isMedalMatchLabel,
  isPointCapReached,
  pointCapEndsBout,
  boutOutcomes,
  chainAllowsLevelEnd,
  isDoubleLossBout,
  isSoftClockLocked,
  leadingColor,
  maxDoubleHitEndReason,
  maxDoubleHitZeroesScores,
  pendingLevelStep,
  pointCapWinnerColor,
  roundOutcome,
  roundWinTarget,
  seriesResult,
  timeIsFinished,
  winnerColorFrom,
  type DecisionEdition,
  type Match,
  type MatchFormatConfig,
  type BoutOutcome,
  type LevelStep,
  type MatchScore,
  type MaxDoubleHitEndReason,
  type MaxDoubleHitOutcome,
  type RoundEvaluation,
  type RoundScorer,
  type ScoringDirection,
  type TimerMode,
} from '@myclash/rules';
import type { MatchEndDecision } from './types';
// The default match format is a plain literal in @myclash/types — see its
// docblock for why that side owns it. The schema below must still PRODUCE it,
// which match-format.test.ts asserts by parsing an empty config.
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import { TeamSwapRuleSchema } from './team-swap-schema';

// The arithmetic moved to @myclash/rules, which has no dependencies and is
// therefore reachable from the scoring pad. Re-exported so nothing importing
// from this module changed.
export {
  DEFAULT_MATCH_FORMAT_CONFIG,
  applyScoringDirection,
  computeMatchFormatScore,
  displayClockMs,
  EDITION_2026_04,
  EDITION_2026_10,
  effectiveTimeLimitSeconds,
  evaluateRound,
  getEffectiveBestOf,
  getEffectiveMatchTimeLimitSeconds,
  getEffectiveMaxDoubles,
  getPointCapWinnerSideId,
  isMedalMatchLabel,
  isPointCapReached,
  pointCapEndsBout,
  boutOutcomes,
  chainAllowsLevelEnd,
  isDoubleLossBout,
  isSoftClockLocked,
  leadingColor,
  maxDoubleHitEndReason,
  maxDoubleHitZeroesScores,
  pendingLevelStep,
  pointCapWinnerColor,
  roundWinTarget,
  seriesResult,
  timeIsFinished,
  winnerColorFrom,
};
export type {
  BoutOutcome,
  DecisionEdition,
  LevelStep,
  MaxDoubleHitEndReason,
  MaxDoubleHitOutcome,
  RoundEvaluation,
  RoundScorer,
};

// Afterblow netting lives in @myclash/rules -- the zero-dependency core. This
// file used to carry its own copy, and said why in a comment: kept local "so
// the ruleset engine stays dependency-free (zod only) and isn't pulled into
// every app Dockerfile's workspace build graph". That was a PACKAGE constraint,
// not a capability one. @myclash/rules has no dependencies at all, so the
// reason is gone and the two copies are one. Re-exported so nothing importing
// from this module changed.
import { computeAfterblowDeltas, type AfterblowMode } from '@myclash/rules';

export { computeAfterblowDeltas };
export type { AfterblowMode };

export const ScoringDirectionSchema = z.enum(['normal', 'reverse_zero_loses']);
export const TimerModeSchema = z.enum(['countdown', 'countup']);
export const MaxDoubleHitOutcomeSchema = z.enum([
  'double_loss_zero_scores',
  'draw_zero_scores',
  'result_stands',
]);

/** Best-of value: an odd integer ≥ 1 (1 = single round). */
const BestOfValueSchema = z
  .number()
  .int()
  .refine((n) => n >= 1 && n % 2 === 1, { message: 'bestOf must be an odd number ≥ 1' });

/**
 * One remedy for a level bout. `extra_time` is the only one that is not
 * terminal — see {@link LevelStep}.
 */
export const LevelStepSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('draw') }),
  z.object({ kind: z.literal('sudden_death') }),
  z.object({ kind: z.literal('extra_time'), seconds: z.number().int().min(1).max(3600) }),
]);

/**
 * A phase's chain of remedies, at least one step long and ending on a terminal
 * one.
 *
 * The refinement is what makes the bad state unrepresentable rather than
 * merely undesirable: a chain ending in `extra_time` describes a bout that can
 * come back level for ever, so the referee would work to the end of the chain
 * and still have no way to finish the bout. It is a 400 in the organiser's
 * editor instead.
 */
export const LevelChainSchema = z
  .array(LevelStepSchema)
  .min(1)
  .refine((steps) => steps[steps.length - 1]?.kind !== 'extra_time', {
    message: 'the last step must be draw or sudden_death — extra time can end level again',
  });

export const LevelAtTimeConfigSchema = z
  .object({
    pool: LevelChainSchema.default([{ kind: 'draw' }]),
    /** Optional, falling back to `pool` — see `timeLimitsSeconds.swiss`. */
    swiss: LevelChainSchema.optional(),
    bracket: LevelChainSchema.default([
      { kind: 'extra_time', seconds: 60 },
      { kind: 'sudden_death' },
    ]),
    finals: LevelChainSchema.default([
      { kind: 'extra_time', seconds: 60 },
      { kind: 'sudden_death' },
    ]),
  })
  // A FUNCTION default, unlike its number-valued siblings: an object literal
  // default is ONE shared reference, and these values are arrays of objects.
  .default(() => ({
    pool: [{ kind: 'draw' as const }],
    bracket: [{ kind: 'extra_time' as const, seconds: 60 }, { kind: 'sudden_death' as const }],
    finals: [{ kind: 'extra_time' as const, seconds: 60 }, { kind: 'sudden_death' as const }],
  }));

export const BestOfConfigSchema = z
  .object({
    pool: BestOfValueSchema.default(1),
    /** Optional, falling back to `pool` — see `timeLimitsSeconds.swiss`. */
    swiss: BestOfValueSchema.optional(),
    bracket: BestOfValueSchema.default(1),
    finals: BestOfValueSchema.default(1),
  })
  .default({ pool: 1, bracket: 1, finals: 1 });

const ScoringUnitSchema = z.enum(['points', 'venues']);

/** Venues a round is fought over: a whole number from 1 to 50. */
const VenueCountSchema = z.number().int().positive().max(50);

const VenuesPerRoundConfigSchema = z
  .object({
    pool: VenueCountSchema.default(5),
    /** Optional, falling back to `pool` — see `timeLimitsSeconds.swiss`. */
    swiss: VenueCountSchema.optional(),
    bracket: VenueCountSchema.default(5),
    finals: VenueCountSchema.default(5),
  })
  .default({ pool: 5, bracket: 5, finals: 5 });

export const MatchFormatConfigSchema = z.object({
  // Federal-rulebook (FFAMHE) baseline. A ruleset stores only the values its
  // author changed, in tf_config.matchFormat (TF v1 and its copies) or
  // match_format_defaults (club formula rulesets); everything it does not
  // store is read from these defaults, in the editor and at Tournament seed.
  pointCap: z.number().int().positive().default(10),
  scoringDirection: ScoringDirectionSchema.default('normal'),
  timerMode: TimerModeSchema.default('countdown'),
  timeLimitsSeconds: z
    .object({
      pool: z.number().int().positive().nullable().default(90),
      /**
       * Deliberately `.optional()` and NOT `.default()`. Every ruleset config
       * persisted before the Swiss format lacks this key; a default would
       * materialise 90s into all of them on the next round-trip and make the
       * "Swiss inherits the pool clock" fallback unreachable.
       */
      swiss: z.number().int().positive().nullable().optional(),
      bracket: z.number().int().positive().nullable().default(90),
      finals: z.number().int().positive().nullable().default(90),
    })
    .default({ pool: 90, bracket: 90, finals: 90 }),
  softClockLimitSeconds: z.number().int().min(0).default(5),
  maxDoubleHits: z.number().int().positive().nullable().default(4),
  maxDoubleHitOutcome: MaxDoubleHitOutcomeSchema.default('double_loss_zero_scores'),
  // Best-of-N rounds per phase; ⌈N/2⌉ round wins decides the match. 1 = single
  // round (default everywhere — unchanged behaviour). See getEffectiveBestOf.
  bestOf: BestOfConfigSchema,
  // What a level bout is worth, per phase, as an ordered chain of remedies.
  // Pool draws; bracket and finals play extra time and then sudden death. See
  // `pendingLevelStep` and `chainAllowsLevelEnd`.
  levelAtTime: LevelAtTimeConfigSchema,
  // Points (every format before venues) or venues: a round of N won exchanges,
  // ended early once the lead cannot be caught unless `stopWhenDecided` is off.
  // The last two are read only in venues mode. See `roundOutcome`.
  scoringUnit: ScoringUnitSchema.default('points'),
  venuesPerRound: VenuesPerRoundConfigSchema,
  stopWhenDecided: z.boolean().default(true),
  teamSwap: TeamSwapRuleSchema.optional(), // never a default: absent when unused (the fingerprint)
});

/**
 * The shape is declared in `@myclash/rules`; this schema VALIDATES INTO it.
 *
 * That is the inversion the extraction is for. `MatchFormatConfig` used to be
 * `z.infer<typeof MatchFormatConfigSchema>`, so every consumer of the type
 * needed zod on its import path, and `@myclash/types` answered that by
 * hand-writing a second structurally identical interface that nothing checked
 * against this one.
 *
 * The assertion below is that check, and it is a compile error rather than a
 * test: add a field to the schema without adding it to the interface, or change
 * a type on either side, and this file stops compiling.
 */
type SchemaOutput = z.infer<typeof MatchFormatConfigSchema>;
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _schemaMatchesTheContract: Exact<SchemaOutput, MatchFormatConfig> = true;
void _schemaMatchesTheContract;

export type { MatchFormatConfig, ScoringDirection, TimerMode };

type LegacyMatchFormatConfig = {
  firstToPoints?: number | null;
  timeLimitSeconds?: number | null;
  maxDoubles?: number | null;
};

/**
 * A match format as it is READ for use: its stored keys ({@link parseMatchFormatConfig}), in force
 * ({@link formatInForce}). Every reader of a format asks this; a write stores the parse.
 */
export function normalizeMatchFormatConfig(input: unknown): MatchFormatConfig {
  return formatInForce(parseMatchFormatConfig(input));
}

/**
 * The format in force: a venues bout always counts up. Resolved at read, once, so every reader
 * of a resolved format (the engine, the pad, the bout-flow chart) sees the one answer, and never
 * stored: a countdown Tournament that tries venues and goes back to points counts down again.
 * A write-time refusal cannot carry it either: venues with a countdown is a legal stored format
 * (the trip back to points above; a ruleset that forces points plays it), so it must parse.
 *
 * Asked AFTER a ruleset's own strip (`scoredMatchFormat` in the API): a ruleset that forces
 * points plays its stored direction.
 */
export function formatInForce(format: MatchFormatConfig): MatchFormatConfig {
  return format.scoringUnit === 'venues' ? { ...format, scoringDirection: 'normal' } : format;
}

/**
 * A match format as stored: validated, its legacy keys folded into the modern ones, and every
 * key as the organiser set it. What a write stores; a reader asks
 * {@link normalizeMatchFormatConfig}.
 */
export function parseMatchFormatConfig(input: unknown): MatchFormatConfig {
  if (!input || typeof input !== 'object') return DEFAULT_MATCH_FORMAT_CONFIG;

  const raw = input as Record<string, unknown> & LegacyMatchFormatConfig;
  const hasSharedShape =
    'pointCap' in raw ||
    'scoringDirection' in raw ||
    'timerMode' in raw ||
    'timeLimitsSeconds' in raw ||
    'softClockLimitSeconds' in raw ||
    'maxDoubleHits' in raw ||
    // Route a config that carries ONLY bestOf through the strict-parse branch
    // below (which preserves it); the legacy branch would silently drop it.
    'bestOf' in raw ||
    // Same for the level-at-time chain, and it is the same bug twice: the
    // legacy branch rebuilds a config from three named legacy keys, so ANY
    // modern key that arrives alone is discarded rather than rejected. The
    // organiser's PATCH returned 200 and their chain was simply not there.
    'levelAtTime' in raw ||
    // And the doubles outcome: a ruleset stores only the fields its author
    // changed (operator ruling 59), so a format holding this key alone is
    // ordinary, and the legacy branch would drop it.
    'maxDoubleHitOutcome' in raw ||
    // The venues keys, the same trap a fourth time: alone, each was dropped.
    'scoringUnit' in raw ||
    'venuesPerRound' in raw ||
    'stopWhenDecided' in raw ||
    // The swap rule, the same trap a fifth time: alone, it would be dropped.
    'teamSwap' in raw;

  if (hasSharedShape) {
    const parsed = MatchFormatConfigSchema.parse(raw);
    const legacyTimeLimit =
      typeof raw.timeLimitSeconds === 'number' || raw.timeLimitSeconds === null
        ? raw.timeLimitSeconds
        : undefined;
    return MatchFormatConfigSchema.parse({
      ...parsed,
      pointCap: typeof raw.firstToPoints === 'number' ? raw.firstToPoints : parsed.pointCap,
      timeLimitsSeconds:
        legacyTimeLimit === undefined
          ? parsed.timeLimitsSeconds
          : {
              pool: legacyTimeLimit,
              bracket: legacyTimeLimit,
              finals: legacyTimeLimit,
            },
      maxDoubleHits:
        typeof raw.maxDoubles === 'number' || raw.maxDoubles === null
          ? raw.maxDoubles
          : parsed.maxDoubleHits,
    });
  }

  const timeLimitSeconds =
    typeof raw.timeLimitSeconds === 'number' || raw.timeLimitSeconds === null
      ? raw.timeLimitSeconds
      : DEFAULT_MATCH_FORMAT_CONFIG.timeLimitsSeconds.pool;

  return MatchFormatConfigSchema.parse({
    pointCap:
      typeof raw.firstToPoints === 'number'
        ? raw.firstToPoints
        : DEFAULT_MATCH_FORMAT_CONFIG.pointCap,
    timeLimitsSeconds: {
      pool: timeLimitSeconds,
      bracket: timeLimitSeconds,
      finals: timeLimitSeconds,
    },
    maxDoubleHits:
      typeof raw.maxDoubles === 'number' || raw.maxDoubles === null
        ? raw.maxDoubles
        : DEFAULT_MATCH_FORMAT_CONFIG.maxDoubleHits,
  });
}

/**
 * The end decision for a ruleset that HAS a doubles ceiling: first to the point
 * cap, then max-doubles. In a bout that counts down, max-doubles first under
 * an edition since 2026-10-11: the order, and why, is `roundOutcome` in
 * `@myclash/rules`, which a round of a best-of bout asks too. This used to be a
 * second copy of it.
 *
 * One owner, because two rulesets need exactly this and they used not to agree.
 * TF_v1 implemented it; `createFormulaRuleset` delegated to `Generic_PointsCap`,
 * which has no ceiling and therefore no `max_doubles` branch — so an
 * org-authored ruleset zeroed its scores at the cap and then had nothing to end
 * on, leaving the bout stuck at 0-0 with every further hit discarded.
 *
 * Max-doubles ends a bout only in pools and Swiss rounds; bracket and finals
 * must resolve to a winner, and `getEffectiveMaxDoubles` returns null there.
 * `score.doubles` is the count of non-voided `double` exchanges.
 *
 * The cap is asked through `pointCapEndsBout` rather than `isPointCapReached`:
 * both fighters can cross it on one afterblow, and a phase that cannot end level
 * must keep the bout open for its remedies instead of completing it with no
 * winner. The label is read for the same reason the time limit reads it — a
 * medal match has its own chain.
 */
export function endOnPointCapOrMaxDoubles(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: MatchScore,
  matchFormat: MatchFormatConfig,
  edition: DecisionEdition,
): MatchEndDecision {
  // The organiser's chosen outcome is resolved into the REASON there, once.
  // Every later reader of the finished bout then has the answer on the row —
  // which the SQL stats function and the cross-event fighter stats need,
  // because neither can reach the tournament's match format.
  const { autoOver, endReason } = roundOutcome(match, score, matchFormat, edition);
  return { isOver: autoOver, reason: endReason };
}
