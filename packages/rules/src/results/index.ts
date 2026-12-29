/**
 * @myclash/rules/results — turning what happened into an order.
 *
 * Pool and Swiss standings, the tiebreak chains that break them, and the
 * promotion step that reads a ranking and decides who enters a bracket where.
 * Every function here is pure: it is handed rows and hands back rows.
 *
 * This is a SUBPATH, not part of the root barrel, for the same reason
 * `./scheduling` is one. `@myclash/types` re-exports the root, `packages/ui`
 * imports `@myclash/types`, and all three apps bundle `packages/ui` — so a
 * value on the root barrel ships to every client. No client ranks a Pool.
 *
 * What did NOT come across from `apps/api`: the PostgREST embed shapes. A row
 * spelled `pool_members` / `registration_id` is a database projection, and
 * mapping it belongs in the API adapter.
 */
// The terminal ordering key. Exported because the same machine-dependent
// comparison it replaces also appears outside this package.
export { byCodepoint } from './by-codepoint';

export { countHits } from './hit-count';
export type { HitCount } from './hit-count';

export { applyRanking } from './standings';
export type { StandingsRow } from './standings';

// One order over the pool rounds, by the Tournament's ranking card (S2 part 2).
export { rankAcrossRounds, rankWithinPools } from './pool-rounds-ranking';
export type { AcrossRow, PoolPlaceOf, RoundTable } from './pool-rounds-ranking';
// Who goes on after a round, and the bracket's "By Pool place" last seats (decision 49).
export { PickDoesNotFit, whoGoesOn } from './who-goes-on';
export type { RoundTie } from './who-goes-on';
export { stepField } from './step-field';
export type { StepField } from './step-field';

export { buildSwissRankingChain, headToHeadWithin, opponentTiebreaks } from './swiss-tiebreaks';
export type { SwissOutcome, SwissResultRecord } from './swiss-tiebreaks';

export {
  buildCrossPoolSnakeRanking,
  buildR1SeedingPlan,
  diffR1SeedingPlan,
  parseSeed,
  placePoolQualifiers,
  seedLayoutOf,
  seedingSourceKind,
} from './bracket-r1-seeding';
export type { PoolRanking, RankedEntrant, SeedLayout } from './bracket-r1-seeding';

export { rankByRating, rankBySeed, rankRandom } from './r1-ranking';
export type { SeedableEntrant } from './r1-ranking';

// ── The League: cross-EVENT aggregation ─────────────────────────────────────
// A league table is stale by DEFAULT — recompute is never triggered by a match
// completing — which is the inverse of what a reader assumes, and why the
// freshness rules are a module rather than a flag.
export { attachDecidingTiebreaks } from './league-standings-rows';
export type { LeagueDecidingTiebreak } from './league-standings-rows';

export { aggregateClubStandings } from './league-club-standings';
export type { ClubStandingRow, UnaffiliatedBucket } from './league-club-standings';

export { computeLeagueFreshness } from './league-freshness';
export type { LeagueFreshnessReport, LinkedTournamentChange } from './league-freshness';

export { DEFAULT_LEAGUE_SCORING_CONFIG, normalizeScoringConfig } from './league-types';
export type {
  LeagueRankingRow,
  LeagueScoringConfig,
  LeagueTieBreaker,
  LeagueTournamentContribution,
  TournamentContributionInput,
} from './league-types';

export {
  FALLBACK_FFAMHE_2026,
  computeRankingsFromContributions,
  groupKey,
  leagueSettingsKey,
  medalFor,
  pointsForRank,
} from './league-scoring';

// A fighter's own record across every event they have entered.
export { buildFighterCareer } from './fighter-career';
export type {
  CareerExchangeInput,
  CareerLeagueRankingInput,
  CareerMatchInput,
  CareerPenaltyInput,
  CareerProtestInput,
  CareerRegistrationInput,
  FighterCareerStats,
  FighterEventStat,
  FighterPenalty,
  FighterScope,
  TournamentPlacement,
} from './fighter-career';
