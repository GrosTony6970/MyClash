/**
 * The built-in rulesets other than TF_v1 written as a club formula ruleset: what a club's copy of one
 * starts from (design of 2026-12-30). Until it is edited, a copy scores and ranks as its original;
 * `built-in-copies.parity.test.ts` (the API's pool-standings) proves it on the real table. TF_v1's is
 * `tfV1AsFormula`.
 *
 * Pure: no I/O.
 */
import { DEFAULT_FORMULA_CONSTANTS, type FormulaConfig, type FormulaNode } from './formula/types';
import type { FormulaDoublePenalty } from './tf_v1/double-penalty';
import type { Target } from './tf_v1/targets';

export interface BuiltInAsFormula {
  formula: Omit<FormulaConfig, 'doublePenaltyFormula'> & {
    doublePenaltyFormula: FormulaDoublePenalty | null;
  };
  hasPoolDraws: boolean;
  /** Set when the original scores a target list its catalogue row need not hold. */
  targets?: Target[];
  /** What the original plays whatever its match format stores. */
  matchFormat?: { maxDoubleHits: null; scoringUnit: 'points' };
}

const times = (
  count: 'victories' | 'ties',
  worth: 'pointsPerVictory' | 'pointsPerTie',
): FormulaNode => ({
  type: 'binop',
  op: '*',
  left: { type: 'var', name: count },
  right: { type: 'var', name: worth },
});

const WINS = times('victories', 'pointsPerVictory');
const WINS_AND_DRAWS: FormulaNode = {
  type: 'binop',
  op: '+',
  left: WINS,
  right: times('ties', 'pointsPerTie'),
};
const LEAGUE_POINTS = { ...DEFAULT_FORMULA_CONSTANTS, pointsPerVictory: 3, pointsPerTie: 1 };
const ONE_A_WIN = { ...DEFAULT_FORMULA_CONSTANTS, pointsPerVictory: 1, pointsPerTie: 0 };
const HITS_THEN_DOUBLES: FormulaConfig['tiebreakers'] = [
  { variable: 'hitDifference', direction: 'desc' },
  { variable: 'doubleHits', direction: 'asc' },
];

const COPIES: Record<string, BuiltInAsFormula> = {
  Wessex_League: {
    formula: {
      scoreFormula: WINS_AND_DRAWS,
      constants: LEAGUE_POINTS,
      tiebreakers: HITS_THEN_DOUBLES,
      doublePenaltyFormula: null,
    },
    hasPoolDraws: true,
  },
  Wessex_League_Doubles: {
    formula: {
      scoreFormula: {
        type: 'binop',
        op: '-',
        left: WINS_AND_DRAWS,
        right: { type: 'var', name: 'doublePenalty' },
      },
      constants: LEAGUE_POINTS,
      tiebreakers: HITS_THEN_DOUBLES,
      doublePenaltyFormula: { perBout: 'floor(n/2)' },
    },
    hasPoolDraws: true,
  },
  Wessex_League_Wins: {
    formula: {
      scoreFormula: WINS,
      constants: ONE_A_WIN,
      tiebreakers: [
        { variable: 'pointsDifference', direction: 'desc' },
        { variable: 'doubleHits', direction: 'asc' },
      ],
      doublePenaltyFormula: null,
    },
    hasPoolDraws: false,
  },
  Generic_PointsCap: {
    formula: {
      scoreFormula: WINS,
      constants: ONE_A_WIN,
      tiebreakers: [
        { variable: 'pointsDifference', direction: 'desc' },
        { variable: 'pointsScored', direction: 'desc' },
      ],
      doublePenaltyFormula: null,
    },
    hasPoolDraws: true,
    // Every hit is worth 1, there is no doubles limit, and venues are not offered.
    targets: [{ name: 'Hit', value: 1 }],
    matchFormat: { maxDoubleHits: null, scoringUnit: 'points' },
  },
};

/** A built-in's copy, or null for TF_v1 and for a code that is no built-in. */
export function builtInAsFormula(code: string): BuiltInAsFormula | null {
  return Object.hasOwn(COPIES, code) ? structuredClone(COPIES[code]!) : null;
}
