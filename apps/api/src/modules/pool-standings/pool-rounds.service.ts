import { Injectable } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  rankAcrossRounds,
  rankWithinPools,
  type AcrossRow,
  type PoolPlaceOf,
  type RoundTable,
} from '@myclash/rules/results';
import type { RankingRule } from '@myclash/rules';
import { withLevels, withPicks } from '@myclash/types/level-picks';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { normalizeRulesetVersion } from '../events/ruleset-defaults';
// Value import ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import {
  formatOfTournament,
  isDrawn,
  phaseOfRound,
  poolPhasesOf,
  shownRound,
  type PoolPhase,
} from '../phases/pool-phases';
import { SupabaseService } from '../supabase/supabase.service';
import { cutLine } from './cut-line';
import { levelPicksOf } from './level-picks-store';
import { poolRanking } from './per-bout';
import { tiersOfRounds } from './pool-tiers';
import { PoolStandingsService, type PoolStandingsResponse } from './pool-standings.service';

/** A Pool of the by-pool standings: its name, round and status, and its rows. */
type StandingsPool = Extract<PoolStandingsResponse, { pools: unknown }>['pools'][number];

/**
 * What a round left: the order after it, and whether it is over. Entrants exactly level stand in the
 * order the organiser picked (0359); those nobody answered for are `levelWithAbove` still.
 */
export interface RankingAfter {
  format: TournamentFormat;
  phases: PoolPhase[];
  /** The round asked for: `'last'` is the format's last. */
  round: PoolRound;
  /** Every Fighter of the drawn rounds up to this one, best first, by the Tournament's card. */
  rows: Array<AcrossRow<PoolStandingsRow> & { levelRank?: number }>;
  /**
   * The same Fighters as one table, the levels ignored (S2 part 3): what "one common table" reads.
   * Equal to `rows` in a Tournament without levels.
   */
  commonRows: Array<AcrossRow<PoolStandingsRow>>;
  /**
   * Each Pool of this round, best first (`rankWithinPools`): the order "By Pool place" reads, for
   * who goes on, the cut line and the bracket. Empty while the round is not drawn.
   */
  byPool: Array<Omit<StandingsPool, 'rows'> & { rows: Array<PoolPlaceOf<PoolStandingsRow>> }>;
  /** Every bout of the round is completed or voided, and it has one. */
  roundOver: boolean;
}

/** The bout statuses that end a bout: the round is over when every one of its bouts has one. */
const ENDED = '(completed,voided)';

/**
 * The ranking over the pool rounds (S2 part 2; `rankAcrossRounds`, `@myclash/rules/results`): one
 * order of the Fighters after a round, by the Tournament's ranking card. Who goes on, the bracket's
 * seeds, the final places and the League points read it. Only drawn rounds count.
 */
@Injectable()
export class PoolRoundsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly standings: PoolStandingsService,
    private readonly rulesets: RulesetResolver,
  ) {}

  /** The order after `round`; `'last'`: after the format's last round, what a bracket seeds from. */
  async rankingAfter(tournamentId: string, asked: PoolRound | 'last'): Promise<RankingAfter> {
    const db = this.supabase.service;
    const [format, phases, picks] = await Promise.all([
      formatOfTournament(db, tournamentId),
      poolPhasesOf(db, tournamentId),
      levelPicksOf(db, tournamentId),
    ]);
    const round = asked === 'last' ? format.poolRounds : asked;
    const { tables, chain } = await this.tablesUpTo(tournamentId, phases, round, format);
    const rows = withPicks(rankAcrossRounds(tables, format.ranking, chain), picks);
    const common = rankAcrossRounds(tables, format.ranking, chain, { tiers: false });
    const phase = phaseOfRound(phases, round);
    const earlier = tables.filter((table) => table.round < round);
    const [pools, over] = await Promise.all([
      phase && isDrawn(phase) ? this.poolsOf(tournamentId, round, earlier, chain) : [],
      roundOver(db, phase),
    ]);
    const byPool = pools.map((pool) => ({ ...pool, rows: withPicks(pool.rows, picks) }));
    const commonRows = withPicks(common, picks);
    return { format, phases, round, rows, commonRows, byPool, roundOver: over };
  }

  /** Each Pool of a drawn round, best first, level Fighters parted by the rounds before. */
  private async poolsOf(
    tournamentId: string,
    round: PoolRound,
    earlier: ReadonlyArray<RoundTable<PoolStandingsRow>>,
    chain: readonly RankingRule[],
  ): Promise<RankingAfter['byPool']> {
    const answer = await this.standings.getPoolStandings(tournamentId, 'by-pool', round);
    const pools = 'pools' in answer ? answer.pools : [];
    return rankWithinPools(pools, earlier, chain);
  }

  /**
   * The overall table of one round (the Standings tab's "Overall", call 4). Round 1 is its own
   * table; a later round is the ranking that decides who goes on, among that round's Fighters:
   * their averages when the card says "all rounds". A round with levels shows Upper first, but in
   * one table when its way back is "one common table" (S2 part 3, plan call 11). Fighters level on
   * everything stand in the order the organiser picked, as in the bracket and the final places.
   */
  async overallTable(
    tournamentId: string,
    round: PoolRound | 'shown',
  ): Promise<PoolStandingsResponse> {
    const db = this.supabase.service;
    const phases = await poolPhasesOf(db, tournamentId);
    const asked = round === 'shown' ? shownRound(phases) : round;
    const [table, picks] = await Promise.all([
      this.standings.getPoolStandings(tournamentId, 'overall', asked),
      levelPicksOf(db, tournamentId),
    ]);
    if (!('rows' in table)) return table;
    if (asked === 1) {
      const rows = withPicks(withLevels(table.rows), picks);
      return {
        ...table,
        rows: rows.map(({ levelWithAbove: _level, levelRank: _rank, ...row }) => row),
      };
    }
    const format = await formatOfTournament(db, tournamentId);
    const { tables, chain } = await this.tablesUpTo(tournamentId, phases, asked, format);
    const only = new Set(table.rows.map((row) => row.entrantId));
    const common = format.cuts[asked - 2]?.tiers?.back.way === 'common';
    const ranked = rankAcrossRounds(tables, format.ranking, chain, { tiers: !common, only });
    return { ...table, rows: withPicks(ranked, picks) };
  }

  /** The line under who goes on, in a round's standings (`cut-line.ts`); 'shown': a reader's. */
  async cutOf(tournamentId: string, round: PoolRound | 'shown'): Promise<StandingsCut | null> {
    const db = this.supabase.service;
    const asked = round === 'shown' ? shownRound(await poolPhasesOf(db, tournamentId)) : round;
    const rankingAfter = (id: string, r: PoolRound) => this.rankingAfter(id, r);
    return cutLine({ db, rankingAfter }, tournamentId, asked);
  }

  /**
   * Each drawn round's overall table up to `round`, with each round's levels when the format has
   * any (`tierOf`), and the chain they are ranked by (`poolRanking`: the ruleset's, per bout when
   * the Tournament says so). A format without levels reads no level.
   */
  private async tablesUpTo(
    tournamentId: string,
    phases: readonly PoolPhase[],
    round: PoolRound,
    format: TournamentFormat,
  ): Promise<{ tables: Array<RoundTable<PoolStandingsRow>>; chain: RankingRule[] }> {
    const drawn = phases.filter((phase) => isDrawn(phase) && phase.round <= round);
    const db = this.supabase.service;
    const hasTiers = format.cuts.some((cut) => cut.tiers !== null);
    const [answers, started, tiers, settings] = await Promise.all([
      Promise.all(
        drawn.map((phase) => this.standings.getPoolStandings(tournamentId, 'overall', phase.round)),
      ),
      Promise.all(drawn.map((phase) => roundStarted(db, phase.id))),
      hasTiers
        ? tiersOfRounds(
            db,
            drawn.map((phase) => phase.id),
          )
        : new Map(),
      settingsOf(db, tournamentId),
    ]);
    const tables = drawn.map((phase, i) => {
      const answer = answers[i]!;
      const tierOf = tiers.get(phase.id);
      return {
        round: phase.round,
        rows: 'rows' in answer ? answer.rows : [],
        started: started[i]!,
        ...(tierOf ? { tierOf } : {}),
      };
    });
    const first = answers[0];
    if (!first) return { tables, chain: [] };
    // The standings resolved the same pair already, and refuse one that resolves to nothing.
    const ruleset = await this.rulesets.resolve(
      first.rulesetCode,
      normalizeRulesetVersion(first.rulesetVersion),
    );
    if (!ruleset) throw new Error(`Ruleset ${first.rulesetCode} v${first.rulesetVersion} is gone`);
    return { tables, chain: poolRanking(ruleset, settings).rankingChain };
  }
}

/** The Tournament's own ruleset settings, raw: `poolRanking` reads its switch off them. */
async function settingsOf(db: SupabaseClient, tournamentId: string): Promise<unknown> {
  const { data, error } = await db
    .from('tournaments')
    .select('ruleset_config')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return (data as { ruleset_config: unknown } | null)?.ruleset_config ?? null;
}

/**
 * A bout of the round is running, paused or completed: until then the round counts in no average
 * of the "all rounds" cards (`RoundTable.started`; the operator, 2026-12-15). Counted, never read.
 */
async function roundStarted(db: SupabaseClient, phaseId: string): Promise<boolean> {
  const { count, error } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('phase_id', phaseId)
    .in('status', ['running', 'paused', 'completed']);
  if (error) throw databaseFailed('the read of matches', error);
  return (count ?? 0) > 0;
}

/** Every bout of the round is completed or voided, and it has one. Counted, so never cut at 1000. */
async function roundOver(db: SupabaseClient, phase: PoolPhase | undefined): Promise<boolean> {
  if (!phase || !isDrawn(phase)) return false;
  const count = (open: boolean) => {
    const query = db
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('phase_id', phase.id);
    return open ? query.not('status', 'in', ENDED) : query;
  };
  const [all, open] = await Promise.all([count(false), count(true)]);
  if (all.error) throw databaseFailed('the read of matches', all.error);
  if (open.error) throw databaseFailed('the read of matches', open.error);
  return (all.count ?? 0) > 0 && (open.count ?? 0) === 0;
}
