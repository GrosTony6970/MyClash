/**
 * The ranking over the pool rounds counts the level (S2 part 3, Task 2; decisions 27, 57).
 *
 * The story: 6 Fighters fought round 1. After it, Ada and Ben went Upper, Cleo and Dan went
 * Lower, Eve and Fay went home. In round 2 Cleo, in the Lower Pool, wins more than anyone. Outside
 * the bracket, Upper is above Lower and Lower above home, whatever the card.
 */
import { describe, expect, it } from 'vitest';
import type { PoolTier } from '../pool-rounds';
import type { RankingRule } from '../ranking';
import { rankAcrossRounds, type RoundTable } from './pool-rounds-ranking';
import { applyRanking, type StandingsRow } from './standings';

const WINS_FIRST: RankingRule[] = [
  { key: 'W', direction: 'desc' },
  { key: 'score', direction: 'desc' },
];

const row = (name: string, W: number, score: number): StandingsRow => ({
  rank: 0,
  entrantId: `id-${name}`,
  displayName: name,
  club: null,
  status: 'completed',
  stats: { W, score },
});

const table = (
  round: number,
  rows: Array<[string, number, number]>,
  tiers?: Record<string, PoolTier>,
): RoundTable => ({
  round,
  started: true,
  rows: applyRanking(
    rows.map(([name, W, score]) => row(name, W, score)),
    WINS_FIRST,
  ),
  ...(tiers
    ? { tierOf: new Map(Object.entries(tiers).map(([name, t]) => [`id-${name}`, t])) }
    : {}),
});

// Eve had the best round 1 of all, and went home: only the ranking card's averages see her.
const ROUND_1 = table(1, [
  ['Ada', 3, 10],
  ['Ben', 3, 8],
  ['Cleo', 2, 9],
  ['Dan', 2, 7],
  ['Eve', 3, 30],
  ['Fay', 0, 2],
]);
const ROUND_2_TIERS = { Ada: 'upper', Ben: 'upper', Cleo: 'lower', Dan: 'lower' } as const;
const ROUND_2 = table(
  2,
  [
    ['Cleo', 2, 20],
    ['Ada', 1, 5],
    ['Dan', 1, 4],
    ['Ben', 0, 1],
  ],
  ROUND_2_TIERS,
);

const names = (rows: ReadonlyArray<{ displayName: string }>) => rows.map((r) => r.displayName);

describe('Upper above Lower above home, whatever the card', () => {
  it('last round: Upper by their table, then Lower, then those who went home', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'last-round', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Ben', 'Cleo', 'Dan', 'Eve', 'Fay']);
    expect(rows.map((r) => r.tier)).toEqual([
      'upper',
      'upper',
      'lower',
      'lower',
      undefined,
      undefined,
    ]);
  });

  it('stage first: the same groups, each by its averages', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'stage-first', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Ben', 'Cleo', 'Dan', 'Eve', 'Fay']);
  });

  it('score first with levels is stage first (decision 57)', () => {
    // By averages alone Eve (3 W) and Cleo (2 W) would pass Ada (2 W, 7.5) and Ben.
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'score-first', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Ben', 'Cleo', 'Dan', 'Eve', 'Fay']);
  });

  it('score first without levels is unchanged: the averages alone', () => {
    const plain = table(2, [
      ['Cleo', 2, 20],
      ['Ada', 1, 5],
      ['Dan', 1, 4],
      ['Ben', 0, 1],
    ]);
    const rows = rankAcrossRounds([ROUND_1, plain], 'score-first', WINS_FIRST);
    expect(names(rows).slice(0, 2)).toEqual(['Eve', 'Cleo']);
  });

  it('tiers false orders the round as one table: the common order', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'last-round', WINS_FIRST, { tiers: false });
    expect(names(rows)).toEqual(['Cleo', 'Ada', 'Dan', 'Ben', 'Eve', 'Fay']);
    expect(rows.some((r) => 'tier' in r)).toBe(false);
  });
});

describe('three rounds', () => {
  // Cleo came back up from the Lower Pools (a seat of round 3); Ben, Upper in round 2, was cut.
  const ROUND_3 = table(3, [
    ['Ada', 1, 3],
    ['Cleo', 0, 2],
  ]);

  it('a Lower Fighter who reached round 3 is above an Upper Fighter cut after round 2', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2, ROUND_3], 'last-round', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Cleo', 'Ben', 'Dan', 'Eve', 'Fay']);
  });

  it("a Fighter's tier is her last round's", () => {
    const withTiers = table(
      3,
      [
        ['Ada', 1, 3],
        ['Cleo', 0, 2],
      ],
      { Ada: 'lower', Cleo: 'upper' },
    );
    const rows = rankAcrossRounds([ROUND_1, ROUND_2, withTiers], 'last-round', WINS_FIRST);
    expect(names(rows).slice(0, 2)).toEqual(['Cleo', 'Ada']);
    expect(rows.find((r) => r.displayName === 'Ada')?.tier).toBe('lower');
    expect(rows.find((r) => r.displayName === 'Ben')?.tier).toBe('upper');
  });
});
