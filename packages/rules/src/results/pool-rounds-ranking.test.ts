/**
 * One ranking over the pool rounds (`pool-rounds-ranking.ts`).
 *
 * The story: 8 Fighters fought round 1, the best 4 went on to round 2. The chain counts wins
 * first, then the score. Each card gives its own order, written out whole.
 */
import { describe, expect, it } from 'vitest';
import type { RankingRule } from '../ranking';
import {
  rankAcrossRounds,
  rankWithinPools,
  sharedRanks,
  type RoundTable,
} from './pool-rounds-ranking';
import { applyRanking, type StandingsRow } from './standings';

const WINS_FIRST: RankingRule[] = [
  { key: 'W', direction: 'desc' },
  { key: 'score', direction: 'desc' },
];

const row = (name: string, stats: Record<string, number | string>): StandingsRow => ({
  rank: 0,
  entrantId: `id-${name}`,
  displayName: name,
  club: null,
  status: 'completed',
  stats,
});

/** A round's overall table, ranked as the standings rank it. */
const table = (
  round: number,
  rows: Array<[string, number, number]>,
  chain: RankingRule[] = WINS_FIRST,
): RoundTable => ({
  round,
  started: true,
  rows: applyRanking(
    rows.map(([name, W, score]) => row(name, { W, score })),
    chain,
  ),
});

const ROUND_1 = table(1, [
  ['Ada', 3, 10],
  ['Ben', 3, 8],
  ['Cleo', 2, 9],
  ['Dan', 2, 7],
  ['Eve', 2, 6],
  ['Fay', 1, 5],
  ['Gus', 1, 4],
  ['Hal', 0, 2],
]);
const ROUND_2 = table(2, [
  ['Cleo', 3, 6],
  ['Ada', 2, 12],
  ['Dan', 1, 10],
  ['Ben', 1, 2],
]);

const names = (rows: ReadonlyArray<{ displayName: string }>) => rows.map((r) => r.displayName);

describe('each card, 8 Fighters, 4 go on', () => {
  it('last round only: round 2 by its table, then those cut by round 1', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'last-round', WINS_FIRST);
    expect(names(rows)).toEqual(['Cleo', 'Ada', 'Dan', 'Ben', 'Eve', 'Fay', 'Gus', 'Hal']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(rows.map((r) => r.lastRound)).toEqual([2, 2, 2, 2, 1, 1, 1, 1]);
    // Her stats are her last round's.
    expect(rows[1]!.stats).toEqual({ W: 2, score: 12 });
  });

  it('all rounds, stage first: the same groups, each by the averages', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'stage-first', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Cleo', 'Ben', 'Dan', 'Eve', 'Fay', 'Gus', 'Hal']);
    expect(rows[0]!.stats).toEqual({ W: 2.5, score: 11 });
    expect(rows[1]!.decidingTiebreak).toEqual({
      key: 'score',
      direction: 'desc',
      mine: 7.5,
      theirs: 11,
    });
  });

  it('all rounds, score first: by the averages, a cut Fighter above one who went on', () => {
    const rows = rankAcrossRounds([ROUND_1, ROUND_2], 'score-first', WINS_FIRST);
    expect(names(rows)).toEqual(['Ada', 'Cleo', 'Eve', 'Ben', 'Dan', 'Fay', 'Gus', 'Hal']);
    expect(rows[2]).toMatchObject({ displayName: 'Eve', lastRound: 1 });
  });
});

describe('a tie on the whole chain', () => {
  // In round 2 Amy and Zoe are level on everything.
  const second = table(2, [
    ['Amy', 1, 5],
    ['Zoe', 1, 5],
  ]);

  it('last round only: her rank of round 1 parts them, not the alphabet', () => {
    const first = table(1, [
      ['Zoe', 3, 9],
      ['Amy', 2, 9],
    ]);
    const rows = rankAcrossRounds([first, second], 'last-round', WINS_FIRST);
    expect(names(rows)).toEqual(['Zoe', 'Amy']);
    expect(rows[1]!.levelWithAbove).toBe(false);
  });

  it('stage first: level on the averages, her rank of her last round parts them', () => {
    const first = table(1, [
      ['Amy', 2, 10],
      ['Zoe', 1, 10],
    ]);
    const last = table(2, [
      ['Zoe', 2, 5],
      ['Amy', 1, 5],
    ]);
    const rows = rankAcrossRounds([first, last], 'stage-first', WINS_FIRST);
    expect(rows.map((r) => [r.displayName, r.stats])).toEqual([
      ['Zoe', { W: 1.5, score: 7.5 }],
      ['Amy', { W: 1.5, score: 7.5 }],
    ]);
    expect(rows[1]!.levelWithAbove).toBe(false);
  });

  it('level in round 1 as well: the alphabet orders them, and says they are level', () => {
    const even = table(1, [
      ['Zoe', 2, 9],
      ['Amy', 2, 9],
    ]);
    const rows = rankAcrossRounds([even, second], 'last-round', WINS_FIRST);
    expect(names(rows)).toEqual(['Amy', 'Zoe']);
    expect(rows.map((r) => r.levelWithAbove)).toEqual([false, true]);
    expect(rows[1]!.decidingTiebreak).toBeNull();
  });
});

describe('rounds fought alike keep the score of one (Done when 10)', () => {
  // TF v1's columns: a score of thirds, hits, doubles; and a chain that counts wins first.
  const TF: RankingRule[] = [
    { key: 'score', direction: 'desc' },
    { key: 'doubles', direction: 'asc' },
  ];
  const stats = { score: 10 / 3, hitsGiven: 7, hitsReceived: 4, doubles: 1, W: 2 };
  const alike = (round: number, chain: RankingRule[]): RoundTable => ({
    round,
    started: true,
    rows: applyRanking([row('Ada', stats), row('Ben', { ...stats, score: 1 })], chain),
  });

  it.each([
    ['TF v1, two rounds', TF, 2],
    ['TF v1, three rounds', TF, 3],
    ['wins first, three rounds', WINS_FIRST, 3],
  ] as const)('%s', (_, chain, rounds) => {
    const tables = Array.from({ length: rounds }, (__, i) => alike(i + 1, [...chain]));
    for (const card of ['stage-first', 'score-first'] as const) {
      const [ada] = rankAcrossRounds(tables, card, chain);
      expect(ada!.stats).toEqual(stats);
    }
  });
});

describe('a round drawn and not started yet (the operator, 2026-12-15)', () => {
  // Round 2 drawn, nobody fought: its table is all zeros. Averaged in, it would halve every figure.
  const notStarted = (round: number, names: string[]): RoundTable => ({
    round,
    started: false,
    rows: applyRanking(
      names.map((name) => row(name, { W: 0, score: 0 })),
      WINS_FIRST,
    ),
  });

  it.each(['stage-first', 'score-first'] as const)(
    '%s: counts in no average, so round 1 gives the numbers',
    (card) => {
      const rows = rankAcrossRounds([ROUND_1, notStarted(2, ['Ada', 'Ben'])], card, WINS_FIRST);
      const ada = rows.find((r) => r.displayName === 'Ada')!;
      expect(ada.stats).toEqual(ROUND_1.rows.find((r) => r.displayName === 'Ada')!.stats);
      expect(ada.lastRound).toBe(2);
    },
  );

  it('one round only: those level with a Fighter who is out are not level with each other', () => {
    // Round 1: Zed first, then Abe and Bea level. Abe stays home; round 2: Bea and Zed level.
    const first = table(1, [
      ['Zed', 3, 9],
      ['Abe', 2, 5],
      ['Bea', 2, 5],
    ]);
    const second = table(2, [
      ['Bea', 1, 4],
      ['Zed', 1, 4],
    ]);
    const only = new Set(['id-Bea', 'id-Zed']);
    const ranked = rankAcrossRounds([first, second], 'last-round', WINS_FIRST, { only });
    // Zed was above Bea in round 1. With Abe taken out first, Bea read as level with Zed there too.
    expect(ranked.map((r) => [r.displayName, r.levelWithAbove])).toEqual([
      ['Zed', false],
      ['Bea', false],
    ]);
  });

  it('with no round started at all, a Fighter reads her own row', () => {
    const [ada] = rankAcrossRounds([notStarted(1, ['Ada'])], 'score-first', WINS_FIRST);
    expect(ada!.stats).toEqual({ W: 0, score: 0 });
  });
});

describe('one table in', () => {
  it.each(['last-round', 'stage-first', 'score-first'] as const)(
    '%s: the same rows, ranks and deciding tiebreaks out',
    (card) => {
      const rows = rankAcrossRounds([ROUND_1], card, WINS_FIRST);
      expect(rows.map(({ lastRound: _last, levelWithAbove: _level, ...rest }) => rest)).toEqual(
        ROUND_1.rows,
      );
    },
  );
});

describe('rankWithinPools: a Pool of round 2, level Fighters parted by round 1', () => {
  // Zoe was 1st of round 1, Amy 2nd; Cleo and Dan shared 3rd. In round 2 they share Pool 5, and
  // Amy and Zoe are level on the chain, as are Cleo and Dan.
  const first = table(1, [
    ['Zoe', 3, 9],
    ['Amy', 2, 9],
    ['Cleo', 1, 9],
    ['Dan', 1, 9],
  ]);
  const pool5 = table(2, [
    ['Amy', 2, 5],
    ['Zoe', 2, 5],
    ['Cleo', 1, 5],
    ['Dan', 1, 5],
  ]).rows;

  it('her rank of round 1 parts two level Fighters, not the alphabet', () => {
    const [pool] = rankWithinPools([{ poolId: 'pool-5', rows: pool5 }], [first], WINS_FIRST);
    expect(pool!.poolId).toBe('pool-5');
    expect(names(pool!.rows)).toEqual(['Zoe', 'Amy', 'Cleo', 'Dan']);
    expect(pool!.rows.map((r) => r.levelWithAbove)).toEqual([false, false, false, true]);
  });

  it('round 1 alone: the table as it is, level rows said level', () => {
    const [pool] = rankWithinPools([{ poolId: 'pool-1', rows: first.rows }], [], WINS_FIRST);
    expect(names(pool!.rows)).toEqual(['Zoe', 'Amy', 'Cleo', 'Dan']);
    expect(pool!.rows.map((r) => r.levelWithAbove)).toEqual([false, false, false, true]);
  });
});

describe('a Fighter who missed a round: three can run in a circle', () => {
  // Every order of the names over the same Fighters: the alphabet decides nothing.
  const NAMES = ['Ada', 'Ben', 'Cleo', 'Dan'];
  const orders = (names: string[]): string[][] =>
    names.length < 2
      ? [names]
      : names.flatMap((name) =>
          orders(names.filter((other) => other !== name)).map((rest) => [name, ...rest]),
        );
  /** The level groups of a ranking, best first. */
  const groupsOf = (rows: ReadonlyArray<{ displayName: string; levelWithAbove: boolean }>) =>
    rows.reduce<string[][]>((groups, row) => {
      if (row.levelWithAbove) groups.at(-1)!.push(row.displayName);
      else groups.push([row.displayName]);
      return groups;
    }, []);
  const sorted = (...groups: string[][]) => groups.map((group) => [...group].sort());

  // Round 1: `one` before `two`, `last` behind. The reserve was not in it. Round 2: the first three
  // level on everything. By round 1 one is before two, and the reserve is level with each of them.
  it('one before two, and a reserve level with both: all three are level', () => {
    for (const [one, two, reserve, last] of orders(NAMES) as [string, string, string, string][]) {
      const round1 = table(1, [
        [one, 2, 9],
        [two, 2, 8],
        [last, 0, 1],
      ]);
      const round2 = table(2, [
        [one, 1, 5],
        [two, 1, 5],
        [reserve, 1, 5],
        [last, 0, 1],
      ]);
      const ranked = rankAcrossRounds([round1, round2], 'last-round', WINS_FIRST);
      expect(groupsOf(ranked)).toEqual(sorted([one, two, reserve], [last]));
    }
  });

  it('two Fighters the round before parts stay parted when nobody missed it', () => {
    for (const [one, two, three, last] of orders(NAMES) as [string, string, string, string][]) {
      const round1 = table(1, [
        [one, 3, 9],
        [two, 2, 9],
        [three, 2, 9],
        [last, 0, 1],
      ]);
      const round2 = table(
        2,
        [one, two, three, last].map((name) => [name, 1, 5] as [string, number, number]),
      );
      const ranked = rankAcrossRounds([round1, round2], 'last-round', WINS_FIRST);
      expect(groupsOf(ranked)).toEqual(sorted([one], [two, three], [last]));
    }
  });

  it('a reserve whom an earlier round places keeps that place: no circle, nobody asked', () => {
    // The reserve won round 1 and missed round 2, where one was before two.
    for (const [one, two, reserve, last] of orders(NAMES) as [string, string, string, string][]) {
      const tables = [
        table(1, [
          [reserve, 3, 9],
          [two, 2, 9],
          [one, 1, 9],
          [last, 0, 1],
        ]),
        table(2, [
          [one, 2, 9],
          [two, 1, 9],
          [last, 0, 1],
        ]),
        table(
          3,
          [one, two, reserve, last].map((name) => [name, 1, 5] as [string, number, number]),
        ),
      ];
      const ranked = rankAcrossRounds(tables, 'last-round', WINS_FIRST);
      expect(groupsOf(ranked)).toEqual([[reserve], [one], [two], [last]]);
    }
  });

  it('a reserve of round 3 who missed round 2: a circle where nobody is level by pairs', () => {
    // Round 2: one before two. Round 1: two before the reserve, the reserve before one.
    for (const [one, two, reserve, last] of orders(NAMES) as [string, string, string, string][]) {
      const tables = [
        table(1, [
          [two, 3, 9],
          [reserve, 2, 9],
          [one, 1, 9],
          [last, 0, 1],
        ]),
        table(2, [
          [one, 2, 9],
          [two, 1, 9],
          [last, 0, 1],
        ]),
        table(
          3,
          [one, two, reserve, last].map((name) => [name, 1, 5] as [string, number, number]),
        ),
      ];
      const ranked = rankAcrossRounds(tables, 'last-round', WINS_FIRST);
      expect(groupsOf(ranked)).toEqual(sorted([one, two, reserve], [last]));
    }
  });

  it('by Pool place: the same three are level in their Pool', () => {
    for (const [one, two, reserve, last] of orders(NAMES) as [string, string, string, string][]) {
      const round1 = table(1, [
        [one, 2, 9],
        [two, 1, 9],
        [last, 0, 1],
      ]);
      const { rows } = table(2, [
        [one, 1, 5],
        [two, 1, 5],
        [reserve, 1, 5],
        [last, 0, 1],
      ]);
      const [pool] = rankWithinPools([{ poolId: 'pool-5', rows }], [round1], WINS_FIRST);
      expect(groupsOf(pool!.rows)).toEqual(sorted([one, two, reserve], [last]));
    }
  });
});

describe('sharedRanks', () => {
  it('gives those level on the whole chain one rank', () => {
    const ranked = table(1, [
      ['Ada', 2, 9],
      ['Ben', 2, 9],
      ['Cleo', 1, 9],
    ]);
    expect([...sharedRanks(ranked.rows)]).toEqual([
      ['id-Ada', 1],
      ['id-Ben', 1],
      ['id-Cleo', 3],
    ]);
  });
});
