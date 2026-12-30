/**
 * A club's copy of a built-in ranks as its original until it is edited (design of 2026-12-30), on the
 * real table: `poolRanking` and `computeStandingsRows`, with the bouts scored by each ruleset. TF_v1's
 * copy has its own proof (`tf_v1.as-formula.parity.test.ts`). And each tie-breaker word orders two
 * fighters its score leaves level.
 */
import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_RULESETS,
  builtInAsFormula,
  createFormulaRuleset,
  EDITION_2026_10,
  FormulaConfigSchema,
  Generic_PointsCap,
  TF_v1,
  type Exchange,
  type FormulaConfig,
  type Ruleset,
} from '@myclash/rulesets';
import { computeStandingsRows, type StandingsMember } from './compute-rows';
import { poolRanking } from './per-bout';

const CODES = [...new Set(BUILT_IN_RULESETS.map(({ code }) => code))].filter(
  (code) => code !== TF_v1.code,
);
const builtIn = (code: string): Ruleset =>
  BUILT_IN_RULESETS.filter((ruleset) => ruleset.code === code).at(-1)!;

const club = (config: FormulaConfig, hasPoolDraws = true) =>
  createFormulaRuleset('custom_x', '1.0.0', 'X', config, EDITION_2026_10, {
    targets: [{ name: 'Hit', value: 1 }],
    hasPoolDraws,
  });

/** Numbers in [0, 1), the same on every run. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const member = (id: string): StandingsMember =>
  ({
    registration_id: id,
    registrations: { id, persons: { id, given_name: id, family_name: 'F', clubs: null } },
  }) as StandingsMember;

type Side = 'red' | 'blue';
interface Fought {
  id: string;
  red: string;
  blue: string;
  winner: Side | null;
  exchanges: Exchange[];
  forfeit: boolean;
}

let made = 0;
const exchange = (type: Exchange['type'], by: Side | null, value = 1): Exchange => ({
  id: `x-${(made += 1)}`,
  clientUuid: `x-${made}`,
  matchId: 'm',
  sequence: made,
  type,
  occurredAt: '',
  firstStrikerColor: by,
  firstStrikeValue: by ? value : null,
  afterblowValue: type === 'afterblow' ? 1 : null,
  noExchangeReason: null,
  voided: false,
});

/** Pools of 6 and 5: the ruleset's own buttons (its targets, its afterblow), doubles, draws, a forfeit. */
function twoPools(seed: number, ruleset: Ruleset): { ids: string[]; bouts: Fought[] } {
  const hasAfterblow = ruleset.metadata?.hasAfterblow === true;
  const values = ruleset.metadata!.targets!.map((target) => target.value);
  const next = numbers(seed);
  const bouts: Fought[] = [];
  const pools = [6, 5].map((size, pool) => Array.from({ length: size }, (_, i) => `p${pool}-${i}`));
  for (const ids of pools) {
    for (const [i, red] of ids.entries()) {
      for (const blue of ids.slice(i + 1)) {
        const exchanges = Array.from({ length: 1 + Math.floor(next() * 7) }, () => {
          const roll = next();
          const by: Side = next() < 0.5 ? 'red' : 'blue';
          if (roll < 0.3) return exchange('double', null);
          const value = values[Math.floor(next() * values.length)]!;
          return exchange(roll < 0.5 && hasAfterblow ? 'afterblow' : 'clean', by, value);
        });
        const roll = next();
        bouts.push({
          id: `m-${bouts.length}`,
          red,
          blue,
          winner: roll < 0.15 ? null : roll < 0.6 ? 'red' : 'blue',
          exchanges,
          forfeit: bouts.length === 3,
        });
      }
    }
  }
  return { ids: pools.flat(), bouts };
}

/** The table of `ruleset`, each bout's points on the board scored by it. */
function table(ruleset: Ruleset, { ids, bouts }: ReturnType<typeof twoPools>, config: object = {}) {
  const { columns, rankingChain, perBout } = poolRanking(ruleset, config);
  return computeStandingsRows({
    members: ids.map(member),
    completedMatches: bouts.map((bout) => {
      const match = { id: bout.id, redSideId: bout.red, blueSideId: bout.blue, phaseType: 'pool' };
      const score = ruleset.computeMatchScore(match as never, bout.exchanges, 'deductive', config);
      return {
        id: bout.id,
        red_registration_id: bout.red,
        blue_registration_id: bout.blue,
        red_score: score.redScore,
        blue_score: score.blueScore,
        winner_registration_id: bout.winner && bout[bout.winner],
        end_reason: bout.forfeit ? 'forfeit' : null,
      };
    }),
    columns,
    rankingChain,
    perBout,
    status: 'completed',
    exchangesByMatch: new Map(bouts.map((bout) => [bout.id, bout.exchanges])),
    forfeitCountByReg: new Map(),
    ruleset,
    runtimeConfig: config,
    afterblowMode: 'deductive',
    duels: false,
  });
}

describe.each(CODES)('a copy of %s', (code) => {
  const original = builtIn(code);
  const start = builtInAsFormula(code)!;
  const copy = club(start.formula, start.hasPoolDraws);
  // What the original plays whatever it stores (Wins only has no doubles limit).
  const own = start.matchFormat ? { matchFormat: start.matchFormat } : {};

  it.each([false, true])(
    'ranks as its original (pools compared per bout: %s)',
    (comparePerBout) => {
      for (let seed = 1; seed <= 40; seed += 1) {
        const pools = twoPools(seed, original);
        const expected = table(original, pools, { comparePerBout });
        const rows = table(copy, pools, { comparePerBout, ...own });
        const places = (of: typeof rows) => of.map((row) => [row.rank, row.entrantId]);
        expect(places(rows), `seed ${seed}`).toEqual(places(expected));
        if (original.rankingChain[0]?.key !== 'score') continue;
        const scores = (of: typeof rows) => of.map((row) => row.stats['score']);
        expect(scores(rows), `seed ${seed}`).toEqual(scores(expected));
      }
    },
  );

  it('is a formula the API stores, and has draws where its original has', () => {
    expect(FormulaConfigSchema.safeParse(start.formula).success).toBe(true);
    expect(copy.metadata?.hasPoolDraws).toBe(original.metadata?.hasPoolDraws !== false);
  });
});

it('a copy of "Wins only" scores a bout as it does: a hit is 1, and doubles never stop it', () => {
  const { targets, matchFormat } = builtInAsFormula(Generic_PointsCap.code)!;
  expect(targets).toEqual(Generic_PointsCap.metadata?.targets);
  const exchanges = [
    exchange('clean', 'red'),
    ...Array.from({ length: 5 }, () => exchange('double', null)),
    exchange('clean', 'red'),
  ];
  const match = { id: 'm', redSideId: 'a', blueSideId: 'b', phaseType: 'pool' } as never;
  const copy = club(builtInAsFormula(Generic_PointsCap.code)!.formula);
  const score = (ruleset: Ruleset, config: object) => {
    const { redScore, blueScore } = ruleset.computeMatchScore(match, exchanges, 'full', config);
    return [redScore, blueScore];
  };
  expect(score(Generic_PointsCap, {})).toEqual([2, 0]);
  expect(score(copy, { matchFormat })).toEqual([2, 0]);
});

it('TF_v1 and an unknown code have none', () => {
  expect(builtInAsFormula('TF_v1')).toBeNull();
  expect(builtInAsFormula('constructor')).toBeNull();
});

describe('each tie-breaker word', () => {
  // Both win once and lose nothing. "z" is better at the word asked, and would be second by name.
  const bout = (id: string, exchanges: Exchange[]): Fought => ({
    id: `m-${id}`,
    red: id,
    blue: `${id}-foe`,
    winner: 'red',
    exchanges,
    forfeit: false,
  });
  const of = (reds: number[], blues: number[]) => [
    ...reds.map((value) => exchange('clean', 'red', value)),
    ...blues.map((value) => exchange('clean', 'blue', value)),
  ];

  it.each([
    ['hitsFor', 'desc', of([1, 1, 1], []), of([2, 2], [])],
    ['hitsAgainst', 'asc', of([2, 2], [2]), of([1], [1, 1])],
    ['hitDifference', 'desc', of([1, 1, 1], [1]), of([2, 2, 1], [1, 1])],
    ['pointsScored', 'desc', of([2, 2], []), of([1, 1, 1], [])],
    ['pointsConceded', 'asc', of([2], [1, 1]), of([2, 2, 2], [2, 1])],
    ['pointsDifference', 'desc', of([2, 2], [1]), of([1, 1, 1, 1], [2])],
  ] as const)('%s puts the better one first', (variable, direction, better, worse) => {
    const pools = { ids: ['a', 'z'], bouts: [bout('a', [...worse]), bout('z', [...better])] };
    const first = (tiebreakers: FormulaConfig['tiebreakers']) => {
      const ruleset = club({ ...builtInAsFormula('Generic_PointsCap')!.formula, tiebreakers });
      const foes = pools.bouts.map(({ blue }) => blue);
      const rows = table(ruleset, { ...pools, ids: [...pools.ids, ...foes] });
      return rows[0]!.entrantId;
    };
    expect(first([{ variable, direction }])).toBe('z');
    // Without it the two are level, and level fighters are in the order of their names.
    expect(first([])).toBe('a');
  });
});
