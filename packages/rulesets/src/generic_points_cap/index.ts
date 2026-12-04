/**
 * packages/rulesets/src/generic_points_cap/index.ts
 *
 * Generic_PointsCap — first-to-N points, no algorithm score.
 * Simple pool play: whoever reaches the point cap first wins.
 * Pool standings are ranked by wins, then points scored, then points received.
 *
 * ARCHITECTURE.md §7.2: "Generic_PointsCap — first-to-N points, no algorithm
 * score (for clubs that just want simple pool play)."
 */
import { z } from 'zod';
import { exchangeDeltas, teamOutOutcome } from '@myclash/rules';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  MatchFormatConfigSchema,
  computeMatchFormatScore,
  parseMatchFormatConfig,
  pointCapEndsBout,
  EDITION_2026_04,
  EDITION_2026_10,
  type DecisionEdition,
  type MatchFormatConfig,
} from '../match-format';
import type {
  AfterblowMode,
  Exchange,
  Match,
  MatchEndDecision,
  MatchScore,
  Ruleset,
  ScoredMatch,
  ScorePoolFightersInput,
  StandingsColumn,
  RankingRule,
} from '../types';

// ── Config ────────────────────────────────────────────────────────────────────

export const GenericPointsCapConfigSchema = z.object({
  matchFormat: z
    .preprocess((value) => parseMatchFormatConfig(value), MatchFormatConfigSchema)
    .default(DEFAULT_MATCH_FORMAT_CONFIG),
  pointsCap: z.number().int().positive().optional(),
  timeLimitSeconds: z.number().int().positive().nullable().optional(),
  pointValues: z
    .object({
      hit: z.number().int().positive().default(1),
    })
    .default({ hit: 1 }),
});

export type GenericPointsCapConfig = z.infer<typeof GenericPointsCapConfigSchema>;
export const GenericPointsCapDefaultConfig: GenericPointsCapConfig =
  GenericPointsCapConfigSchema.parse({});

export function normalizeGenericPointsCapConfig(config: unknown): GenericPointsCapConfig {
  const parsed = GenericPointsCapConfigSchema.parse(config ?? GenericPointsCapDefaultConfig);
  if (parsed.pointsCap !== undefined || parsed.timeLimitSeconds !== undefined) {
    return {
      ...parsed,
      matchFormat: parseMatchFormatConfig({
        ...parsed.matchFormat,
        pointCap: parsed.pointsCap ?? parsed.matchFormat.pointCap,
        timeLimitsSeconds:
          parsed.timeLimitSeconds === undefined
            ? parsed.matchFormat.timeLimitsSeconds
            : {
                pool: parsed.timeLimitSeconds,
                bracket: parsed.timeLimitSeconds,
                finals: parsed.timeLimitSeconds,
              },
      }),
    };
  }
  return parsed;
}

// ── Score computation ─────────────────────────────────────────────────────────

/**
 * Generic_PointsCap has NO doubles ceiling.
 *
 * The ceiling lives on the SHARED match format, so every ruleset that embeds
 * `MatchFormatConfigSchema` inherited it — including this one, which never had a
 * rule for it. The result was a bout that could not be finished: at the 4th
 * double (the schema's default) `computeMatchFormatScore` collapsed both scores
 * to 0-0, `isMatchOver` below has no `max_doubles` branch to end on, and every
 * further hit was discarded by the same zeroing. Verified against the engine
 * before this was written.
 *
 * Stripped here rather than in the schema on purpose: `createFormulaRuleset`
 * parses through this same schema and DOES keep the ceiling, so nulling it at
 * parse time would take the rule away from org-authored rulesets too.
 */
function withoutMaxDoubles(config: GenericPointsCapConfig): GenericPointsCapConfig {
  return { ...config, matchFormat: { ...config.matchFormat, maxDoubleHits: null } };
}

/**
 * The format this ruleset plays: in points, whatever unit it stores, so in the direction it
 * stores (a venues bout counts up only when read in venues: `formatInForce`). Its scorer and its
 * end both read this, since the cap is never reached in venues mode (`isPointCapReached`).
 */
const inPoints = (matchFormat: MatchFormatConfig): MatchFormatConfig => ({
  ...matchFormat,
  scoringUnit: 'points',
});

/**
 * Every hit is worth the one fixed `pointValues.hit`, and an afterblow counts as
 * a clean hit. A club formula ruleset no longer scores this way: it counts the
 * button's value (ruling 2026-11-27).
 *
 * The venues are counted on the exchanges AS FOUGHT, not as rewritten below: an
 * afterblow is priced as a clean hit here, and still wins nobody a venue.
 *
 * Always in points: this ruleset does not offer venues mode, and its
 * `isMatchOver` ends a bout on the cap only. A format holding
 * `scoringUnit: 'venues'` would otherwise price every hit at 1 here while the
 * bout still ended on points. Stripped here rather than in the schema, for the
 * reason `withoutMaxDoubles` gives: a club formula ruleset parses through the
 * same schema and DOES offer venues.
 */
function computeScore(
  match: Pick<Match, 'phaseType' | 'redTeamSize' | 'blueTeamSize'>,
  exchanges: Exchange[],
  config: GenericPointsCapConfig,
): MatchScore {
  const hitValue = config.pointValues.hit;
  const venues = exchanges
    .filter((exchange) => !exchange.voided)
    .map((exchange) => exchangeDeltas(exchange, 'full', 'points').venue);
  const score = computeMatchFormatScore(
    match,
    exchanges.map((exchange) =>
      exchange.type === 'clean' || exchange.type === 'afterblow'
        ? {
            ...exchange,
            type: 'clean',
            firstStrikeValue: hitValue,
            afterblowValue: null,
          }
        : exchange,
    ),
    inPoints(config.matchFormat),
  );
  return {
    ...score,
    redVenuesWon: venues.filter((venue) => venue === 'red').length,
    blueVenuesWon: venues.filter((venue) => venue === 'blue').length,
  };
}

// ── Match end ─────────────────────────────────────────────────────────────────

/**
 * Reads the score the caller already holds. The `time_limit` branch went with
 * the `clockMs` parameter — the only production call passed a literal 0, so it
 * could never fire; `ClockService` ends a bout on time.
 *
 * This ruleset has no doubles ceiling, so it cannot use
 * `endOnPointCapOrMaxDoubles` — but the cap question is the same one, and
 * `pointCapEndsBout` is the shared answer. Reaching the cap with NOBODY ahead
 * (one afterblow scores both fighters) is not a finished bout, and completing it
 * wrote a null winner that stalled the bracket. Under survivor a team out is
 * asked first, as `roundOutcome` asks it, and the cap is not read.
 */
function matchOver(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: MatchScore,
  config: GenericPointsCapConfig,
  edition: DecisionEdition,
): MatchEndDecision {
  if (teamOutOutcome(match, score, inPoints(config.matchFormat))) {
    return { isOver: true, reason: 'team_out' };
  }
  if (pointCapEndsBout(match, score, inPoints(config.matchFormat), edition)) {
    return { isOver: true, reason: 'first_to_points' };
  }
  return { isOver: false, reason: null };
}

// ── Pool scoring ──────────────────────────────────────────────────────────────

/**
 * No algorithm score: rank by wins, then by points differential. The 1000
 * multiplier is what keeps a win ahead of any realistic differential, so the
 * two orderings compose into one number.
 *
 * Points for and against are re-derived from each bout's exchanges rather than
 * read off the stored match score, because this ruleset remaps every hit to its
 * configured `pointValues.hit` first.
 */
function scoreFighters({
  entrantIds,
  completedMatches,
  config,
}: {
  entrantIds: string[];
  completedMatches: ScoredMatch[];
  config: GenericPointsCapConfig;
}): Map<string, number> {
  const stats = new Map(entrantIds.map((id) => [id, { wins: 0, ptsFor: 0, ptsAgainst: 0 }]));

  for (const match of completedMatches) {
    // No ceiling here, and that is now the RULE rather than an omission: this
    // ruleset has no max-doubles concept at all (`metadata.hasMaxDoubles` is
    // false), so there is nothing for pool standings to zero. `phaseType`
    // stays undefined because a finished bout carries no phase.
    const score = computeScore({ phaseType: undefined }, match.exchanges, config);
    const red = stats.get(match.redSideId);
    const blue = stats.get(match.blueSideId);

    if (red) {
      red.wins += match.winnerSideId === match.redSideId ? 1 : 0;
      red.ptsFor += score.redScore;
      red.ptsAgainst += score.blueScore;
    }
    if (blue) {
      blue.wins += match.winnerSideId === match.blueSideId ? 1 : 0;
      blue.ptsFor += score.blueScore;
      blue.ptsAgainst += score.redScore;
    }
  }

  return new Map([...stats].map(([id, s]) => [id, s.wins * 1000 + (s.ptsFor - s.ptsAgainst)]));
}

// ── Standings / ranking declarations ─────────────────────────────────────────

const GENERIC_STANDINGS_COLUMNS: StandingsColumn[] = [
  { key: 'W', label: 'Wins', type: 'number', sortDesc: true },
  { key: 'L', label: 'Losses', type: 'number', sortDesc: false },
  { key: 'D', label: 'Draws', type: 'number', sortDesc: true },
  { key: 'ptsScored', label: 'Points scored', type: 'number', sortDesc: true },
  { key: 'ptsConceded', label: 'Points conceded', type: 'number', sortDesc: false },
  { key: 'diff', label: 'Differential', type: 'number', sortDesc: true },
];

const GENERIC_RANKING_CHAIN: RankingRule[] = [
  { key: 'W', direction: 'desc' },
  { key: 'diff', direction: 'desc' },
  { key: 'ptsScored', direction: 'desc' },
];

// ── Ruleset ───────────────────────────────────────────────────────────────────

/** What every version shares; they differ in their end decision only. */
const GENERIC_SHARED = {
  code: 'Generic_PointsCap',
  displayName: 'Points Cap (Premier à N points)',

  // This ruleset has no afterblow concept — `metadata.hasAfterblow` is false —
  // so the mode is accepted and ignored rather than threaded on.
  computeMatchScore(
    match: Match,
    exchanges: Exchange[],
    _afterblowMode: AfterblowMode,
    config: unknown,
  ) {
    return computeScore(
      match,
      exchanges,
      withoutMaxDoubles(normalizeGenericPointsCapConfig(config)),
    );
  },

  scorePoolFighters({ entrantIds, completedMatches, config }: ScorePoolFightersInput) {
    return scoreFighters({
      entrantIds,
      completedMatches,
      config: normalizeGenericPointsCapConfig(config),
    });
  },

  standingsColumns: GENERIC_STANDINGS_COLUMNS,
  rankingChain: GENERIC_RANKING_CHAIN,

  metadata: {
    hasAfterblow: false,
    // No doubles ceiling. Declared so the tournament form stops offering one,
    // the same way `hasAfterblow` stops it offering afterblow controls.
    hasMaxDoubles: false,
    // No venues mode: it scores and ends in points only (see `computeScore`).
    hasVenues: false,
    defaultAfterblowMode: null,
    afterblowValuation: null,
    afterblowFixedValue: null,
    winBonus: null,
    doublePenaltyFormula: null,
    // A single undifferentiated hit — the case the deepTarget/shallowTarget
    // pair could not express, and the reason `targets` is a list.
    targets: [{ name: 'Hit', value: 1 }],
    deepTargetDefault: null,
    shallowTargetDefault: null,
  },
} satisfies Omit<Ruleset, 'version' | 'decisionEdition' | 'isMatchOver'>;

function genericPointsCap(version: string, decisionEdition: DecisionEdition): Ruleset {
  return {
    ...GENERIC_SHARED,
    version,
    decisionEdition,
    isMatchOver(match: Match, score: MatchScore, config: unknown) {
      return matchOver(match, score, normalizeGenericPointsCapConfig(config), decisionEdition);
    },
  };
}

/**
 * The latest, what a new Tournament gets. Both at zero in a bout that counts
 * down moved on 2026-10-11 here too (`c7cedc92`); it has no doubles limit.
 */
export const Generic_PointsCap = genericPointsCap('1.1.0', EDITION_2026_10);

/** As it decided before 2026-10-11, kept for the bouts fought under it. */
export const Generic_PointsCap_1_0_0 = genericPointsCap('1.0.0', EDITION_2026_04);
