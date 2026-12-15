/**
 * What a bracket seeds from with several pool rounds (`last-round-seeding.ts`; spec, calls 2 and
 * 11): the ranking after the format's last round, its Fighters only.
 */
import { describe, expect, it } from 'vitest';
import type { RankingAfter } from '../pool-standings/pool-rounds.service';
import { lastRoundGate, lastRoundPools, lastRoundSeeds } from './last-round-seeding';
import { oneRoundAfter } from './ranking-after.fixtures';

const TWO = { poolRounds: 2 as const, cuts: [{ goOn: 4, by: 'overall' as const, tiers: null }] };
const R1 = { id: 'r1', round: 1 as const, drawnAt: null, config: {} };
const R2 = { id: 'r2', round: 2 as const, drawnAt: '2026-12-15T13:00:00Z', config: {} };

/** After round 2 of 2: `order` best first, each with the last round she is in. */
function afterTwo(order: Array<[string, number]>, over: Partial<RankingAfter> = {}): RankingAfter {
  const base = oneRoundAfter(
    order.map(([id]) => id),
    [{ poolId: 'pool-5', ids: order.filter(([, round]) => round === 2).map(([id]) => id) }],
  );
  return {
    ...base,
    format: { ...TWO, ranking: 'score-first' },
    phases: [R1, R2],
    round: 2,
    rows: base.rows.map((row, i) => ({ ...row, lastRound: order[i]![1] })),
    ...over,
  };
}

describe('lastRoundSeeds', () => {
  it('score first, a cut Fighter at rank 3: the seeds skip her, ranked 1 to 4', () => {
    const after = afterTwo([
      ['ada', 2],
      ['ben', 2],
      ['cleo', 1],
      ['dan', 2],
      ['eve', 2],
      ['fay', 1],
    ]);
    expect(lastRoundSeeds(after)).toEqual([
      { rank: 1, entrantId: 'ada' },
      { rank: 2, entrantId: 'ben' },
      { rank: 3, entrantId: 'dan' },
      { rank: 4, entrantId: 'eve' },
    ]);
  });

  it('one round: the overall rows as they are', () => {
    expect(lastRoundSeeds(oneRoundAfter(['a', 'b'], [{ poolId: 'p', ids: ['a', 'b'] }]))).toEqual([
      { rank: 1, entrantId: 'a' },
      { rank: 2, entrantId: 'b' },
    ]);
  });
});

describe('lastRoundPools', () => {
  it("each Pool's places in the order of `byPool`", () => {
    const after = oneRoundAfter(['b', 'a'], [{ poolId: 'p', ids: ['b', 'a'] }]);
    expect(lastRoundPools(after)).toEqual([
      {
        poolId: 'p',
        rows: [
          { rank: 1, entrantId: 'b' },
          { rank: 2, entrantId: 'a' },
        ],
      },
    ]);
  });
});

describe('lastRoundGate', () => {
  const done = afterTwo([['ada', 2]]);

  it('the last round drawn and every Pool done: ready', () => {
    expect(lastRoundGate(done)).toBe('ready');
  });

  it('round 1 finished and round 2 not made: not finished (Done when 5)', () => {
    expect(lastRoundGate({ ...done, phases: [R1], byPool: [] })).toBe('not_finished');
  });

  it('round 2 prepared and not drawn: not finished', () => {
    expect(lastRoundGate({ ...done, phases: [R1, { ...R2, drawnAt: null }] })).toBe('not_finished');
  });

  it('a Pool of the last round with a bout to fight: not finished', () => {
    const open = done.byPool.map((pool) => ({ ...pool, status: 'in_progress' as const }));
    expect(lastRoundGate({ ...done, byPool: open })).toBe('not_finished');
  });

  it('the last round drawn with no Pool: no pool data', () => {
    expect(lastRoundGate({ ...done, byPool: [] })).toBe('no_pool_data');
  });
});
