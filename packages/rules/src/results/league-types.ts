import type { FinalRankingResultKind, LeagueRankingDimensions } from '../ranking';

/**
 * Stored on `leagues.scoring_system`. The literals 'ffamhe_tf_2026' and
 * 'custom' are the legacy hard-coded values; any other lowercase code is
 * a reference into the `league_scoring_systems` registry (migration 0068).
 */
export type LeagueScoringSystem = 'ffamhe_tf_2026' | 'custom' | (string & {});
/**
 * Re-exported from `../ranking`, which owns it: the API and every admin screen
 * have to agree on this union, and when each wrote it out as a literal they
 * stopped agreeing. See that module for what the three values mean.
 */
export type { LeagueRankingDimensions };
export type LeagueTieBreaker =
  'total_points' | 'participation_count' | 'medal_count' | 'double_hit_average';

export interface LeagueScoringConfig {
  scoringSystem: LeagueScoringSystem;
  rankingDimensions: LeagueRankingDimensions;
  customPointsByRank?: Record<number, number>;
  tieBreakers: LeagueTieBreaker[];
}

export interface TournamentContributionInput {
  leagueId: string;
  tournamentId: string;
  eventId: string;
  fighterId: string | null;
  fighterName: string;
  clubName: string | null;
  clubCity: string | null;
  weapon: string | null;
  /** League-defined group name (from league_groups). Replaces tournament.category. */
  groupName: string | null;
  finalRank: number;
  /** How this fighter finished, from the shared `computeFinalRanking`. Drives the
   *  medal: champion/runnerUp/third → gold/silver/bronze, so a semi-final loser
   *  placed 3rd with no bronze match ('round') gets no phantom medal. Optional so
   *  callers that only know a rank (pool-only, legacy tests) fall back to
   *  rank 1/2/3 → medal. */
  resultKind?: FinalRankingResultKind;
  doubleHits: number;
  /** The fighter's bib in that Tournament: names a fighter nobody named. Never stored. */
  bib?: number | null;
}

export interface LeagueTournamentContribution {
  leagueId: string;
  tournamentId: string;
  eventId: string;
  fighterId: string;
  fighterName: string;
  clubName: string | null;
  clubCity: string | null;
  rankingGroupKey: string;
  weapon: string | null;
  groupName: string | null;
  finalRank: number;
  leaguePoints: number;
  medal: 'gold' | 'silver' | 'bronze' | null;
  doubleHits: number;
}

export interface LeagueRankingRow {
  leagueId: string;
  rankingGroupKey: string;
  fighterId: string;
  fighterName: string;
  clubName: string | null;
  clubCity: string | null;
  rank: number;
  /**
   * The row's place in its table, 1 to n, in the ranker's order: tied Fighters share a rank but
   * not a position. Stored (migration 0309); the standings read sorts by it. The ranker is its one
   * owner (ruling 1376).
   */
  position: number;
  totalPoints: number;
  participationCount: number;
  medalCount: number;
  doubleHitsTotal: number;
  doubleHitAverage: number;
  perTournament: Array<{
    tournamentId: string;
    eventId: string;
    finalRank: number;
    leaguePoints: number;
  }>;
}

export const DEFAULT_LEAGUE_SCORING_CONFIG: LeagueScoringConfig = {
  scoringSystem: 'ffamhe_tf_2026',
  rankingDimensions: 'weapon',
  tieBreakers: ['total_points', 'participation_count', 'medal_count', 'double_hit_average'],
};

/**
 * Fill a stored `leagues.scoring_config` blob out to a complete config.
 *
 * The column is JSON written by an admin screen and by migrations, so anything
 * may be missing; every gap falls back to `DEFAULT_LEAGUE_SCORING_CONFIG`. An
 * empty `tieBreakers` array counts as missing on purpose — a league with no
 * chain at all would rank on the terminal fighter-name key alone.
 *
 * Was a free function in `apps/api`'s 2,204-line `leagues.service.ts` with five
 * callers. It has no I/O and defaults against the shape declared above, so it
 * belongs beside it.
 */
export function normalizeScoringConfig(input: unknown): LeagueScoringConfig {
  const source = (input ?? {}) as Partial<LeagueScoringConfig> & {
    scoringSystem?: LeagueScoringConfig['scoringSystem'];
    rankingDimensions?: LeagueScoringConfig['rankingDimensions'];
  };
  const scoringSystem = source.scoringSystem ?? DEFAULT_LEAGUE_SCORING_CONFIG.scoringSystem;
  const rankingDimensions =
    source.rankingDimensions ?? DEFAULT_LEAGUE_SCORING_CONFIG.rankingDimensions;
  const tieBreakers =
    source.tieBreakers && source.tieBreakers.length > 0
      ? source.tieBreakers
      : DEFAULT_LEAGUE_SCORING_CONFIG.tieBreakers;
  return {
    scoringSystem,
    rankingDimensions,
    customPointsByRank: source.customPointsByRank,
    tieBreakers,
  };
}
