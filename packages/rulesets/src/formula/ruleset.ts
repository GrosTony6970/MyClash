/**
 * packages/rulesets/src/formula/ruleset.ts
 *
 * Factory that constructs a Ruleset plugin from a stored FormulaConfig
 * (score AST + constants + tiebreakers). The bout score is the shared match
 * format's; the standings/ranking path is custom — that's where the formula
 * lives.
 */
import { normalizeGenericPointsCapConfig } from '../generic_points_cap';
import {
  computeMatchFormatScore,
  endOnPointCapOrMaxDoubles,
  formatInForce,
  type AfterblowMode,
  type DecisionEdition,
} from '../match-format';
import type { Ruleset, StandingsColumn, RankingRule } from '../types';
import { deriveFighterStats, fighterDoublePenalty } from '@myclash/rules';
import { evaluateFormula, type FormulaScope } from '@myclash/rules';
import { renderFormula } from '@myclash/rules';
import { SCORE_DECIMALS } from '@myclash/types/score-decimals';
import type { FormulaDoublePenalty } from '../tf_v1/double-penalty';
import {
  FORMULA_VARIABLE_KEYS,
  TIEBREAK_VARIABLES,
  type DerivedFighterStats,
  type FormulaConfig,
  type FormulaNode,
  type Tiebreaker,
  type TiebreakVariable,
} from './types';

/**
 * Standings columns for a data-authored ruleset.
 *
 * Both of these used to be empty, so a tournament on an org-authored ruleset
 * rendered a "ruleset doesn't expose standings yet" empty state — on top of the
 * API refusing the request outright, because standings resolved through the
 * in-memory registry, which only holds the built-ins.
 *
 * `score` leads the table: it is THIS ruleset's `scoreFormula`, evaluated by
 * scorePoolFighters below. The API must fill that column by asking the
 * ruleset — deriving it itself would substitute TF_v1's hardcoded formula and
 * silently rank an org's pool by somebody else's algorithm.
 *
 * Every other key is derived generically by the API from match scores,
 * exchanges and forfeits, so it is correct for any ruleset.
 */
const FORMULA_STANDINGS_COLUMNS: StandingsColumn[] = [
  { key: 'score', label: 'Score', type: 'number', sortDesc: true, decimals: SCORE_DECIMALS },
  { key: 'W', label: 'Wins', type: 'number', sortDesc: true },
  { key: 'L', label: 'Losses', type: 'number', sortDesc: false },
  { key: 'D', label: 'Draws', type: 'number', sortDesc: true },
  { key: 'F', label: 'Forfeits', type: 'number', sortDesc: false },
  { key: 'ptsScored', label: 'Points scored', type: 'number', sortDesc: true },
  { key: 'ptsConceded', label: 'Points conceded', type: 'number', sortDesc: false },
  { key: 'diff', label: 'Differential', type: 'number', sortDesc: true },
  { key: 'doubles', label: 'Doubles', type: 'number', sortDesc: false },
  { key: 'hitsGiven', label: 'Hits given', type: 'number', sortDesc: true },
  { key: 'hitsReceived', label: 'Hits received', type: 'number', sortDesc: false },
];

/** The hits counted once each: shown by a ruleset that uses their words. */
const HIT_COLUMNS: StandingsColumn[] = [
  { key: 'hitsFor', label: 'Hits for', type: 'number', sortDesc: true },
  { key: 'hitsAgainst', label: 'Hits against', type: 'number', sortDesc: false },
  { key: 'hitDiff', label: 'Hit difference', type: 'number', sortDesc: true },
];

const wordsOf = (node: FormulaNode): string[] => {
  if (node.type === 'binop') return [...wordsOf(node.left), ...wordsOf(node.right)];
  return node.type === 'var' ? [node.name] : [];
};

/** The difference is shown with its two sides, which make it readable; a side used alone, alone. */
function columnsOf({ scoreFormula, tiebreakers }: FormulaConfig): StandingsColumn[] {
  const words = new Set([...wordsOf(scoreFormula), ...tiebreakers.map((tb) => tb.variable)]);
  const all = words.has('hitDifference');
  return [
    ...FORMULA_STANDINGS_COLUMNS,
    ...HIT_COLUMNS.filter((column) => all || words.has(column.key)),
  ];
}

/**
 * The standings column each tie-breaker variable ranks on. Exhaustive over
 * `TIEBREAK_VARIABLES`, so the list the schema accepts and this map cannot
 * drift. `pointsReceived` is not in it: `ptsConceded` (`pointsConceded`) is the
 * bouts' stored scores, penalties included, which is not the same number.
 */
const TIEBREAK_COLUMN_BY_VARIABLE: Record<TiebreakVariable, string> = {
  victories: 'W',
  ties: 'D',
  losses: 'L',
  doubleHits: 'doubles',
  hitsGiven: 'hitsGiven',
  hitsReceived: 'hitsReceived',
  hitsFor: 'hitsFor',
  hitsAgainst: 'hitsAgainst',
  hitDifference: 'hitDiff',
  pointsScored: 'ptsScored',
  pointsConceded: 'ptsConceded',
  pointsDifference: 'diff',
};

function isTiebreakVariable(variable: Tiebreaker['variable']): variable is TiebreakVariable {
  return (TIEBREAK_VARIABLES as readonly string[]).includes(variable);
}

/**
 * Rank by this ruleset's score, then by the author's own tiebreakers.
 *
 * The tiebreakers must be projected onto standings-column keys because the API
 * ranks rows with `applyRanking(rows, rankingChain)` over the rendered columns.
 * This ruleset used to sort its own returned rows by the author's tiebreakers as
 * well, which was dead work: that ordering was discarded, because "overall" mode
 * flattens every pool and ranks them together.
 */
function buildRankingChain(tiebreakers: Tiebreaker[]): RankingRule[] {
  const chain: RankingRule[] = [{ key: 'score', direction: 'desc' }];
  for (const tb of tiebreakers) {
    // The schema refuses any other variable; a config built in code without it
    // still cannot rank on a column that does not exist.
    if (!isTiebreakVariable(tb.variable)) continue;
    const key = TIEBREAK_COLUMN_BY_VARIABLE[tb.variable];
    if (!chain.some((rule) => rule.key === key)) {
      chain.push({ key, direction: tb.direction });
    }
  }
  return chain;
}

/**
 * The grammar an org-authored ruleset declares about itself: what an exchange
 * can be, and what it is worth. Distinct from `FormulaConfig`, which is the
 * ranking half (score AST, constants, tiebreakers).
 *
 * Every field is optional and every default preserves TODAY's behaviour for a
 * row that predates these columns: `hasAfterblow: false` matches the UI, which
 * currently gates afterblow controls on `rulesetCode === 'TF_v1'` and so has
 * never offered them for a custom ruleset.
 */
export interface RulesetGrammar {
  targets?: ReadonlyArray<{ name: string; value: number }> | null;
  hasAfterblow?: boolean | null;
  defaultAfterblowMode?: AfterblowMode | null;
  /** See RulesetMetadata.afterblowValuation. */
  afterblowValuation?: 'fixed' | 'weighted' | null;
  afterblowFixedValue?: number | null;
  /** False: a Pool bout needs a winner, and the settings that record a draw are refused. */
  hasPoolDraws?: boolean | null;
}

/**
 * `decisionEdition` is the end decision of the day the ruleset was published,
 * stored with it (`decision_edition`, migration 0228): a club formula keeps it
 * when the shared decision moves on (ruling "Club formulas", 2026-10-17).
 */
export function createFormulaRuleset(
  code: string,
  version: string,
  displayName: string,
  config: FormulaConfig,
  decisionEdition: DecisionEdition,
  grammar?: RulesetGrammar | null,
): Ruleset {
  const hasAfterblow = grammar?.hasAfterblow ?? false;
  return {
    code,
    version,
    displayName,
    decisionEdition,
    /**
     * The bout score counts each hit at the value of the button pressed, and
     * nets an afterblow by the Tournament's afterblow mode, as TF_v1 does and as
     * the tablet already predicts (ruling 2026-11-27). It used to flatten every
     * hit to Generic_PointsCap's one fixed value and drop the afterblow, so a
     * deep hit worth 2 showed +2 on the tablet and counted +1 on the server.
     *
     * It keeps the configured doubles ceiling, which Generic_PointsCap strips:
     * an org-authored ruleset has the rule.
     */
    computeMatchScore(match, exchanges, afterblowMode, runtimeConfig) {
      const { matchFormat } = normalizeGenericPointsCapConfig(runtimeConfig);
      return computeMatchFormatScore(match, exchanges, formatInForce(matchFormat), afterblowMode);
    },

    /**
     * The cap and the doubles ceiling — the same decision TF_v1 makes, in the
     * same order (in a bout that counts down, the order of its edition).
     *
     * This used to delegate to `Generic_PointsCap.isMatchOver`, which has no
     * `max_doubles` branch because that ruleset has no ceiling. Scoring zeroed
     * both fighters at the cap and nothing ended the bout, so it sat at 0-0 with
     * every further hit discarded by the same zeroing.
     */
    isMatchOver(match, score, runtimeConfig) {
      return endOnPointCapOrMaxDoubles(
        match,
        score,
        formatInForce(normalizeGenericPointsCapConfig(runtimeConfig).matchFormat),
        decisionEdition,
      );
    },

    scorePoolFighters({ entrantIds, completedMatches, afterblowMode, config: runtimeConfig }) {
      const unit = normalizeGenericPointsCapConfig(runtimeConfig).matchFormat.scoringUnit;
      return new Map(
        entrantIds.map((id) => {
          const stats = deriveFighterStats(id, completedMatches, { afterblowMode, unit });
          return [id, evaluateFormula(config.scoreFormula, buildFormulaScope(stats, config))];
        }),
      );
    },

    standingsColumns: columnsOf(config),
    rankingChain: buildRankingChain(config.tiebreakers),

    /**
     * Previously omitted entirely, which made `metadata` undefined for every
     * org-authored ruleset. Anything driving UI off `metadata.hasAfterblow`
     * would then read `undefined` and hide afterblow for exactly the rulesets
     * self-service is meant to empower.
     *
     * `defaultAfterblowMode` is a SEED, not a runtime input: `scorePoolFighters`
     * above is HANDED the tournament's live mode, because exchanges store raw
     * values netted at read.
     */
    metadata: {
      hasAfterblow,
      defaultAfterblowMode: hasAfterblow ? (grammar?.defaultAfterblowMode ?? 'full') : null,
      // `fixed` is the default because it is what every ruleset behaved as
      // before the rule could be declared — a row that says nothing keeps its
      // two-button pad rather than silently doubling it.
      afterblowValuation: hasAfterblow ? (grammar?.afterblowValuation ?? 'fixed') : null,
      afterblowFixedValue: hasAfterblow ? (grammar?.afterblowFixedValue ?? 1) : null,
      targets: grammar?.targets ?? null,
      // Org-authored rulesets KEEP the doubles ceiling (Generic_PointsCap does
      // not), so the tournament form goes on offering one.
      hasMaxDoubles: true,
      hasPoolDraws: grammar?.hasPoolDraws ?? true,
      winBonus: null,
      doublePenaltyFormula: null,
      deepTargetDefault: null,
      shallowTargetDefault: null,
      // Render the authored AST to a display string so a custom ruleset shows
      // its formula on public surfaces, the way TF_v1 ships a static one. Raw
      // variable keys (no i18n) keep the dependency-free package i18n-free; a UI
      // may re-render with localized labels via the same renderFormula.
      scoreFormula: renderFormula(config.scoreFormula),
    },
  };
}

export function buildFormulaScope(
  stats: Partial<DerivedFighterStats>,
  config: FormulaConfig,
): FormulaScope {
  const scope: Partial<FormulaScope> = {};
  for (const key of FORMULA_VARIABLE_KEYS) {
    scope[key] = 0;
  }
  return {
    ...(scope as FormulaScope),
    victories: stats.victories ?? 0,
    ties: stats.ties ?? 0,
    losses: stats.losses ?? 0,
    doubleHits: stats.doubleHits ?? 0,
    hitsGiven: stats.hitsGiven ?? 0,
    hitsReceived: stats.hitsReceived ?? 0,
    pointsReceived: stats.pointsReceived ?? 0,
    hitsFor: stats.hitsFor ?? 0,
    hitsAgainst: stats.hitsAgainst ?? 0,
    hitDifference: stats.hitDifference ?? 0,
    pointsPerVictory: config.constants.pointsPerVictory,
    pointsPerTie: config.constants.pointsPerTie,
    pointsPerLoss: config.constants.pointsPerLoss,
    // The named double-penalty sub-formula, evaluated over this fighter's
    // doubles (all of them, or each bout's), becomes the `doublePenalty` the score formula references.
    // Absent → the flat constant (default 0), so a ruleset with no double-hit
    // penalty is unchanged.
    doublePenalty:
      config.doublePenaltyFormula != null
        ? fighterDoublePenalty(
            stats.doublesPerBout ?? [stats.doubleHits ?? 0],
            config.doublePenaltyFormula as FormulaDoublePenalty,
          )
        : config.constants.doublePenalty,
  };
}
