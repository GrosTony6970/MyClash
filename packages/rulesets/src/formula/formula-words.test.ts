/**
 * The words a club formula gained to write a Wessex-style ruleset (design of 2026-12-30): the hits
 * counted once each, the board's points as tie-breakers, the doubles counted bout by bout, and a
 * ruleset with no draws in its Pools.
 */
import { describe, expect, it } from 'vitest';
import { deriveFighterStats } from '@myclash/rules';
import { EDITION_2026_10 } from '../match-format';
import { TFv1ConfigSchema } from '../tf_v1/config';
import type { Exchange, ScoredMatch } from '../types';
import { createFormulaRuleset, type RulesetGrammar } from './ruleset';
import {
  DEFAULT_FORMULA_CONSTANTS,
  FormulaConfigSchema,
  type FormulaConfig,
  type FormulaNode,
  type VariableKey,
} from './types';

const v = (name: VariableKey): FormulaNode => ({ type: 'var', name });

function hit(over: Partial<Exchange> = {}): Exchange {
  return {
    id: 'x',
    clientUuid: 'x',
    matchId: 'm',
    sequence: 1,
    type: 'clean',
    occurredAt: '',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}
const double = (voided = false) => hit({ type: 'double', firstStrikerColor: null, voided });
const doubles = (n: number) => Array.from({ length: n }, () => double());

/** A bout of Anna (red) and Ben, nobody ahead, with these exchanges. */
const bout = (id: string, exchanges: Exchange[]): ScoredMatch => ({
  id,
  redSideId: 'anna',
  blueSideId: 'ben',
  winnerSideId: null,
  endReason: null,
  redScore: 0,
  blueScore: 0,
  exchanges,
});

const club = (config: Partial<FormulaConfig>, grammar?: RulesetGrammar) =>
  createFormulaRuleset(
    'Club_X',
    '1.0.0',
    'Club X',
    {
      scoreFormula: v('victories'),
      constants: DEFAULT_FORMULA_CONSTANTS,
      tiebreakers: [],
      ...config,
    },
    EDITION_2026_10,
    grammar,
  );

const scoreOf = (config: Partial<FormulaConfig>, bouts: ScoredMatch[], id = 'anna') =>
  club(config)
    .scorePoolFighters({
      entrantIds: ['anna', 'ben'],
      completedMatches: bouts,
      afterblowMode: 'deductive',
      config: {},
    })
    .get(id);

describe('the hits, each counted once', () => {
  const bouts = [
    bout('m1', [
      hit({ firstStrikeValue: 2 }),
      hit({ type: 'afterblow', firstStrikeValue: 2, afterblowValue: 1 }),
      hit({ firstStrikerColor: 'blue' }),
      double(),
      hit({ voided: true }),
    ]),
    bout('m2', [hit()]),
  ];

  it('are what the standings count, whatever a target is worth', () => {
    const stats = deriveFighterStats('anna', bouts, { afterblowMode: 'deductive', unit: 'points' });
    expect(stats).toMatchObject({ hitsFor: 3, hitsAgainst: 1, hitDifference: 2 });
    expect(stats.hitsGiven).toBe(4);
  });

  it('are words of the score formula', () => {
    expect(scoreOf({ scoreFormula: v('hitsFor') }, bouts)).toBe(3);
    expect(scoreOf({ scoreFormula: v('hitsAgainst') }, bouts)).toBe(1);
    expect(scoreOf({ scoreFormula: v('hitDifference') }, bouts, 'ben')).toBe(-2);
  });
});

describe('the double-hit penalty, bout by bout', () => {
  const penalty = (doublePenaltyFormula: FormulaConfig['doublePenaltyFormula']) => ({
    scoreFormula: v('doublePenalty'),
    doublePenaltyFormula,
  });
  const one = [bout('m1', doubles(3))];
  const each = [bout('m1', doubles(1)), bout('m2', doubles(1)), bout('m3', doubles(1))];

  it('takes 1 for every second double of a bout, and over the pool for every second of all', () => {
    expect(scoreOf(penalty({ perBout: 'floor(n/2)' }), one)).toBe(1);
    expect(scoreOf(penalty({ perBout: 'floor(n/2)' }), each)).toBe(0);
    expect(scoreOf(penalty('floor(n/2)'), one)).toBe(1);
    expect(scoreOf(penalty('floor(n/2)'), each)).toBe(1);
  });

  it('runs any rule on each bout, a formula of the club included', () => {
    const squared: FormulaNode = {
      type: 'binop',
      op: '*',
      left: v('doubleHits'),
      right: v('doubleHits'),
    };
    const uneven = [bout('m1', doubles(1)), bout('m2', doubles(2))];
    expect(scoreOf(penalty({ perBout: squared }), uneven)).toBe(1 + 4);
    expect(scoreOf(penalty(squared), uneven)).toBe(9);
  });

  it('does not count a voided double', () => {
    expect(scoreOf(penalty({ perBout: 'floor(n/2)' }), [bout('m', [double(), double(true)])])).toBe(
      0,
    );
  });

  it('is stored by a club formula and refused by TF_v1', () => {
    const config = {
      scoreFormula: v('victories'),
      constants: DEFAULT_FORMULA_CONSTANTS,
      tiebreakers: [],
    };
    const accepts = (doublePenaltyFormula: unknown) =>
      FormulaConfigSchema.safeParse({ ...config, doublePenaltyFormula }).success;
    expect(accepts({ perBout: 'floor(n/2)' })).toBe(true);
    expect(accepts({ perBout: { perBout: 'n' } })).toBe(false);
    expect(accepts({ perBout: 'n', extra: 1 })).toBe(false);
    expect(TFv1ConfigSchema.safeParse({ doublePenaltyFormula: { perBout: 'n' } }).success).toBe(
      false,
    );
  });
});

describe('the table of a club ruleset', () => {
  const HIT_COLUMNS = ['hitsFor', 'hitsAgainst', 'hitDiff'];
  const keys = (config: Partial<FormulaConfig>) =>
    club(config).standingsColumns.map(({ key }) => key);

  it('gains the hit columns the score or a tie-breaker uses, the difference with its sides', () => {
    const hits = (config: Partial<FormulaConfig>) =>
      keys(config).filter((key) => HIT_COLUMNS.includes(key));
    expect(hits({})).toEqual([]);
    const nested: FormulaNode = {
      type: 'binop',
      op: '+',
      left: v('victories'),
      right: { type: 'binop', op: '-', left: v('ties'), right: v('hitsAgainst') },
    };
    expect(hits({ scoreFormula: nested })).toEqual(['hitsAgainst']);
    expect(hits({ tiebreakers: [{ variable: 'hitDifference', direction: 'desc' }] })).toEqual(
      HIT_COLUMNS,
    );
  });
});

describe('a club ruleset with no draws', () => {
  it('says so, and every other one has them', () => {
    expect(club({}, { hasPoolDraws: false }).metadata?.hasPoolDraws).toBe(false);
    expect(club({}, { hasPoolDraws: null }).metadata?.hasPoolDraws).toBe(true);
    expect(club({}).metadata?.hasPoolDraws).toBe(true);
  });
});
