import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { isOverrideReason, normalizeMatchFormatConfig } from '@myclash/rulesets';
import type { StandingsColumn, RankingRule, Exchange, Ruleset } from '@myclash/rulesets';
import { afterblowModeInForce } from '@myclash/types';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { computeStandingsRows } from './compute-rows';
import { hitsByMatch } from './hits-by-match';
import { formulaInWords, poolRanking } from './per-bout';
import { applyRanking, type StandingsRow } from '@myclash/rules/results';
import { sideKey } from '@myclash/types/side-key';
import { withSideOf, type CompletedBout, type PoolWithMembers } from './pool-rows';
import { poolStartedOf, poolStatusOf } from './pool-status';
import { SupabaseService } from '../supabase/supabase.service';
// Value import ON PURPOSE — `import type` erases the DI metadata Nest needs to
// resolve the provider (see modules/matches/di-wiring.regression.test.ts).
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { pointsPolicyOf } from '../matches/winner-decision';
import { normalizeRulesetVersion } from '../events/ruleset-defaults';
import { databaseFailed } from '../../common/database-failed';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import { poolPhasesOf, shownRound } from '../phases/pool-phases';

// Re-exported so existing consumers keep importing StandingsRow from here.
export type { StandingsRow } from '@myclash/rules/results';

/**
 * The ruleset context a fighter page needs to EXPLAIN a placing, projected onto
 * the public standings payload (which otherwise carries only a raw code). The
 * per-column labels for a deciding tiebreak already live in `columns`; this adds
 * the human ruleset name and the score formula's display string. A formula
 * ruleset renders its AST into that string, and TF_v1 ships a static one, so
 * `scoreFormula` is null only for a coded ruleset with no formula (e.g.
 * Generic_PointsCap).
 */
export interface RulesetDerivationMeta {
  label: string;
  scoreFormula: string | null;
  /** Short prefix of the tournament's effective (scoring, penalty) content hash
   *  — a verifiable identity token supplementing the human label. Null until the
   *  tournament has been stamped. */
  contentFingerprint: string | null;
}

export type PoolStandingsResponse =
  | {
      rulesetCode: string;
      rulesetVersion: string;
      ruleset: RulesetDerivationMeta;
      columns: StandingsColumn[];
      rows: PoolStandingsRow[];
    }
  | {
      rulesetCode: string;
      rulesetVersion: string;
      ruleset: RulesetDerivationMeta;
      columns: StandingsColumn[];
      pools: Array<{
        poolId: string;
        poolName: string;
        /** The pool round the Pool is in (0313). */
        round: PoolRound;
        /** Its level in a round with levels (0320); absent otherwise, so one round answers as before. */
        tier?: PoolTier;
        status: 'in_progress' | 'completed';
        /** A bout of it is running, paused or completed: `status` says `in_progress` before that too. */
        started: boolean;
        rows: PoolStandingsRow[];
      }>;
    };

@Injectable()
export class PoolStandingsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly rulesets: RulesetResolver,
  ) {}

  /**
   * The standings of one pool round, or by Pool of every round. The round is REQUIRED, so each
   * caller says which it means: two rounds in one overall table would hold a Fighter twice.
   * `'shown'` is the round a reader who names none is shown (`shownRound`: the last drawn one).
   */
  async getPoolStandings(
    tournamentId: string,
    mode: 'overall',
    round: PoolRound | 'shown',
  ): Promise<PoolStandingsResponse>;
  async getPoolStandings(
    tournamentId: string,
    mode: 'by-pool',
    round: PoolRound | 'shown' | 'every',
  ): Promise<PoolStandingsResponse>;
  async getPoolStandings(
    tournamentId: string,
    mode: 'by-pool' | 'overall',
    round: PoolRound | 'shown' | 'every',
  ): Promise<PoolStandingsResponse>;
  async getPoolStandings(
    tournamentId: string,
    mode: 'by-pool' | 'overall',
    round: PoolRound | 'shown' | 'every',
  ): Promise<PoolStandingsResponse> {
    // 1. Tournament + ruleset.
    const { data: tournament, error: tournamentError } = await this.supabase.service
      .from('tournaments')
      .select(
        'id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, ruleset_content_hash',
      )
      .eq('id', tournamentId)
      .maybeSingle();
    if (tournamentError) throw databaseFailed('the read of tournaments', tournamentError);
    if (!tournament) throw new NotFoundException(`Tournament ${tournamentId} not found`);

    const rulesetCode = (tournament as { ruleset_code: string }).ruleset_code;
    const rulesetVersion = (tournament as { ruleset_version: string }).ruleset_version;
    // afterblow netting for the score formula (deductive subtracts the
    // afterblow from the attacker). Lives in scoring_config_json, defaults full.
    const afterblowMode = afterblowModeInForce(
      (tournament as { scoring_config_json?: unknown }).scoring_config_json,
    );
    // The engine reads afterblowMode off the raw config object even though it
    // is stored in scoring_config_json rather than ruleset_config, so splice it
    // on — the same shape ScoringService hands the engine.
    const rulesetConfig =
      (tournament as { ruleset_config?: Record<string, unknown> | null }).ruleset_config ?? {};
    const runtimeConfig = { ...rulesetConfig, afterblowMode };
    // The tables follow the Tournament's format of now (`bout-rules.ts`; call 26).
    const duels =
      normalizeMatchFormatConfig(rulesetConfig['matchFormat'] ?? {}).teamDuels !== undefined;

    // Resolve through RulesetResolver rather than the in-memory registry. The
    // registry only ever holds the built-ins (TF_v1, Generic_PointsCap), so an
    // org-authored custom ruleset 400'd here — standings were the one surface
    // that could not see it, even though scoring resolved it fine.
    //
    // normalizeRulesetVersion STAYS. Tournaments created before the
    // createTournament fix persisted the raw '1' shorthand, and the resolver's
    // registry short-circuit (what keeps TF_v1 working) is keyed on '1.0.0';
    // is_system rows are deliberately never resolvable via the DB path.
    const ruleset = await this.rulesets.resolve(
      rulesetCode,
      normalizeRulesetVersion(rulesetVersion),
    );
    if (!ruleset) {
      throw new BadRequestException(`Ruleset ${rulesetCode} v${rulesetVersion} not registered`);
    }

    const { columns, rankingChain, perBout } = poolRanking(ruleset, rulesetConfig);
    const contentHash =
      (tournament as { ruleset_content_hash?: string | null }).ruleset_content_hash ?? null;
    const rulesetMeta: RulesetDerivationMeta = {
      label: ruleset.displayName,
      scoreFormula: formulaInWords(ruleset, perBout),
      contentFingerprint: contentHash ? contentHash.slice(0, 12) : null,
    };

    // 2. The Pool phases asked for: one round, or every round by Pool.
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    const wanted =
      round === 'every'
        ? phases
        : phases.filter((p) => p.round === (round === 'shown' ? shownRound(phases) : round));
    if (wanted.length === 0) {
      return mode === 'overall'
        ? { rulesetCode, rulesetVersion, ruleset: rulesetMeta, columns, rows: [] }
        : { rulesetCode, rulesetVersion, ruleset: rulesetMeta, columns, pools: [] };
    }
    const phaseIds = wanted.map((p) => p.id);
    const roundOfPhase = new Map(wanted.map((p) => [p.id, p.round]));

    // 3. Pools + members.
    const { data: pools, error: poolsError } = await this.supabase.service
      .from('pools')
      .select(
        // `persons` has no `display_name` column — that lives on
        // `global_persons`. Compose the visible name from given+family
        // in computeRows below.
        // A seat holds a Registration or a team (0282); a team's out status marks its row (1348).
        'id, name, tier, phase_id, pool_members(registration_id, team_id, registrations(id, persons(id, given_name, family_name, clubs(id, name, abbreviation))), teams(id, name, color, logo_url, out_status))',
      )
      .in('phase_id', phaseIds)
      .order('sort_order', { ascending: true });
    if (poolsError) throw databaseFailed('the read of pools', poolsError);
    const poolRows = (pools ?? []) as unknown as PoolWithMembers[];
    const withSide = withSideOf(poolRows);

    // 4. Matches in this phase.
    // NOTE: do NOT select a column that doesn't exist on `matches` (there is no
    // `scoring_payload` column). PostgREST fails the whole select on an unknown
    // column, and silently swallowing that error here made every pool look
    // empty → standings all-zero, pools never "completed", bracket never
    // auto-populated. Check the error and throw instead of degrading silently.
    const { data: matches, error: matchesError } = await this.supabase.service
      .from('matches')
      .select(
        'id, pool_id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, red_score, blue_score, winner_registration_id, winner_team_id, end_reason, rounds_json, current_round',
      )
      .in('phase_id', phaseIds);
    if (matchesError) throw databaseFailed('the read of matches', matchesError);
    const matchRows = (matches ?? []) as Array<CompletedBout & { pool_id: string; status: string }>;

    // 4b. Exchanges + forfeits for completed matches — the source for the
    // ruleset's score formula and the hits/doubles/forfeit columns. The
    // pre-removal code read these from a non-existent `scoring_payload` column,
    // which is why those columns showed 0. We now derive them from the
    // `exchanges` table via the canonical computeAggregates/computeScore.
    const completedMatchIds = matchRows.filter((m) => m.status === 'completed').map((m) => m.id);
    const exchangesByMatch = await hitsByMatch(this.supabase.service, completedMatchIds);
    const forfeitCountByReg = new Map<string, number>();
    // The live forfeit's policy, per bout: what a duel bout's points read (call 24).
    const forfeitPolicyByMatch = new Map<string, string>();
    if (completedMatchIds.length > 0) {
      const { data: ffRows, error: ffErr } = await this.supabase.service
        .from('match_forfeits')
        .select('match_id, forfeiting_registration_id, forfeiting_team_id, score_policy, reason')
        .in('match_id', completedMatchIds)
        .is('voided_at', null)
        // Nor one whose Fighter left the bout (`replaced_at`, ruling 1215).
        .is('replaced_at', null);
      if (ffErr) throw databaseFailed('the read of match_forfeits', ffErr);
      for (const r of (ffRows ?? []) as Array<{
        match_id: string;
        forfeiting_registration_id: string | null;
        forfeiting_team_id: string | null;
        score_policy: string;
        reason: string;
      }>) {
        const policy = pointsPolicyOf(r);
        if (policy !== null) forfeitPolicyByMatch.set(r.match_id, policy);
        // match_forfeits also holds result OVERRIDES, which are not forfeits: counting one would
        // deduct an F from a fighter whose result was merely corrected, or decided.
        if (isOverrideReason(r.reason)) continue;
        // The side that forfeited: a Registration or a team, exactly one
        // (`match_forfeits_forfeiting_one_kind`, 0282).
        const side = sideKey(r.forfeiting_registration_id, r.forfeiting_team_id);
        if (side === null) throw new Error('A forfeit names neither a Registration nor a team');
        forfeitCountByReg.set(side, (forfeitCountByReg.get(side) ?? 0) + 1);
      }
    }

    // 5. Per-pool standings.
    const perPool = poolRows.map((pool) => {
      const poolMatches = matchRows.filter((m) => m.pool_id === pool.id);
      const completed = poolMatches
        .filter((m) => m.status === 'completed')
        .map((m) => ({ ...m, forfeit_policy: forfeitPolicyByMatch.get(m.id) ?? null }));
      const poolStatus = poolStatusOf(poolMatches);
      const rows = this.computeRows(
        pool,
        completed,
        columns,
        rankingChain,
        poolStatus,
        exchangesByMatch,
        forfeitCountByReg,
        ruleset,
        runtimeConfig,
        afterblowMode,
        duels,
        perBout,
      ).map(withSide);
      const poolRound = roundOfPhase.get(pool.phase_id) ?? 1;
      return {
        poolId: pool.id,
        poolName: pool.name,
        round: poolRound,
        ...(pool.tier ? { tier: pool.tier } : {}),
        status: poolStatus,
        started: poolStartedOf(poolMatches),
        rows,
      };
    });

    if (mode === 'by-pool') {
      return { rulesetCode, rulesetVersion, ruleset: rulesetMeta, columns, pools: perPool };
    }

    // 6. Overall: flatten + re-rank globally.
    const allRows = perPool.flatMap((p) => p.rows);
    const ranked = applyRanking(allRows, rankingChain).map(withSide);
    return { rulesetCode, rulesetVersion, ruleset: rulesetMeta, columns, rows: ranked };
  }

  private computeRows(
    pool: PoolWithMembers,
    completedMatches: CompletedBout[],
    columns: StandingsColumn[],
    rankingChain: RankingRule[],
    poolStatus: 'in_progress' | 'completed',
    exchangesByMatch: Map<string, Exchange[]>,
    forfeitCountByReg: Map<string, number>,
    ruleset: Ruleset,
    runtimeConfig: unknown,
    afterblowMode: 'full' | 'deductive',
    duels: boolean,
    perBout: boolean,
  ): StandingsRow[] {
    // The body lives in compute-rows.ts so the Swiss standings can reuse it.
    // `forceScore` is deliberately NOT set: the pool path calls the ruleset for
    // a score only when the columns declare one, and keeping that guard here is
    // what makes this move behaviour-identical.
    return computeStandingsRows({
      members: pool.pool_members,
      completedMatches,
      columns,
      rankingChain,
      status: poolStatus,
      exchangesByMatch,
      forfeitCountByReg,
      ruleset,
      runtimeConfig,
      afterblowMode,
      duels,
      perBout,
    });
  }
}
