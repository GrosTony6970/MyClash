/**
 * Pools of different sizes: how a Pool ranks when its Tournament compares them per bout
 * (`ruleset_config.comparePerBout`). The ONE owner of the switch's effect, read by the standings and
 * by the order over the pool rounds, so both rank on the same number. The division itself is
 * `computeStandingsRows`', after the ruleset's own score: no ruleset and no stored formula knows of it.
 * A Swiss phase and a bracket never ask.
 */
import type { RankingRule, Ruleset, StandingsColumn } from '@myclash/rulesets';
import { SCORE_DECIMALS } from '@myclash/types/score-decimals';

export interface PoolRanking {
  columns: StandingsColumn[];
  rankingChain: RankingRule[];
  /** The leading number is divided by the bouts the fighter finished. */
  perBout: boolean;
}

const WINS_PER_BOUT: StandingsColumn = {
  key: 'winsPerBout',
  label: 'Wins per bout',
  type: 'number',
  sortDesc: true,
  decimals: SCORE_DECIMALS,
};

/**
 * The columns and the ranking chain of a Pool. A ruleset led by its score keeps both, the score then
 * read per bout. One led by the wins ("Wins only") gets a column of its own for them, and the plain
 * wins leave the chain: as a total they would part two level fighters by the size of their Pool.
 *
 * A stored switch is ignored where the ruleset does not offer it (`hasPerBout`: TF_v1).
 */
export function poolRanking(ruleset: Ruleset, config: unknown): PoolRanking {
  const { standingsColumns: columns, rankingChain } = ruleset;
  const asked = (config as { comparePerBout?: unknown } | null)?.comparePerBout === true;
  if (!asked || ruleset.metadata?.hasPerBout === false) {
    return { columns, rankingChain, perBout: false };
  }
  if (rankingChain[0]?.key === 'score') {
    const withDecimals = columns.map((column) =>
      column.key === 'score' ? { ...column, decimals: SCORE_DECIMALS } : column,
    );
    return { columns: withDecimals, rankingChain, perBout: true };
  }
  return {
    columns: [WINS_PER_BOUT, ...columns],
    rankingChain: [
      { key: WINS_PER_BOUT.key, direction: 'desc' },
      ...rankingChain.filter(({ key }) => key !== 'W'),
    ],
    perBout: true,
  };
}

/**
 * The chain a table was ranked by, told from its own `columns`. The order over the pool rounds asks it:
 * a second read of the switch could disagree with the tables it orders (a save between the two), and
 * that order also seeds the bracket.
 */
export function rankingChainOf(
  ruleset: Ruleset,
  columns: ReadonlyArray<Pick<StandingsColumn, 'key'>>,
): RankingRule[] {
  const comparePerBout = columns.some(({ key }) => key === WINS_PER_BOUT.key);
  return poolRanking(ruleset, { comparePerBout }).rankingChain;
}

/** The score formula in words, as the public page shows it, with the division when there is one. */
export function formulaInWords(ruleset: Ruleset, perBout: boolean): string | null {
  const formula = ruleset.metadata?.scoreFormula ?? null;
  if (formula === null || !perBout) return formula;
  // A built-in's reads "score = …"; a club formula's is the expression alone.
  const [, name = '', maths = ''] = /^(score = )?(.*)$/s.exec(formula) ?? [];
  return `${name}(${maths}) / bouts`;
}
