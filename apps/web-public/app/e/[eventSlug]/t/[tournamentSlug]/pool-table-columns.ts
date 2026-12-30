import { SCORE_DECIMALS } from '@myclash/types/score-decimals';
import type { OverallColumn } from './tournament-data';

/** A stat as a table prints it: with the column's fixed decimal places when set. */
export function formatStat(c: OverallColumn, value: unknown): string {
  if (value == null || value === '') return '—';
  if (c.decimals != null) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n)) return n.toFixed(c.decimals);
  }
  return String(value);
}

/** What a Pool's own table shows beside its fixed columns (wins, points, doubles). */
export interface PoolColumns {
  /** The numbers the ruleset ranks on that no fixed column holds. */
  ranked: OverallColumn[];
  /** The score, as the ruleset declares it; null for one that has none ("Wins only"). */
  score: OverallColumn | null;
}

/** Without them, a Fighter could stand above another with nothing on the page to say why. */
const RANKED_BESIDE: ReadonlySet<string> = new Set(['winsPerBout', 'hitDiff']);
/** The hits a club ruleset ranks on with no difference: beside one, they are only its two sides. */
const HIT_SIDES: ReadonlySet<string> = new Set(['hitsFor', 'hitsAgainst']);

const SCORE: OverallColumn = {
  key: 'score',
  label: 'Score',
  type: 'number',
  decimals: SCORE_DECIMALS,
};

/** `declared`: the answer's `columns`. None yet (the first draw, a failed read): the score alone. */
export function poolColumnsOf(declared: readonly OverallColumn[] | undefined): PoolColumns {
  if (!declared) return { ranked: [], score: SCORE };
  const sides = !declared.some((column) => column.key === 'hitDiff');
  return {
    ranked: declared.filter(({ key }) => RANKED_BESIDE.has(key) || (sides && HIT_SIDES.has(key))),
    score: declared.find((column) => column.key === 'score') ?? null,
  };
}
