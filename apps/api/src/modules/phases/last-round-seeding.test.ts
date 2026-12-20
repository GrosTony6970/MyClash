/**
 * What a bracket seeds from with several pool rounds (`last-round-seeding.ts`; spec, calls 2 and
 * 11): the ranking after the format's last round, its Fighters only.
 */
import { describe, expect, it } from 'vitest';
import type { RankingAfter } from '../pool-standings/pool-rounds.service';
import type { SeedLayout } from '@myclash/rules/results';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import {
  lastRoundGate,
  lastRoundPools,
  lastRoundSeating,
  lastRoundSeeds,
  tiersSeatingRefusal,
} from './last-round-seeding';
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
    format: { ...DEFAULT_FORMAT, ...TWO, ranking: 'score-first' },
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
    expect(lastRoundSeeds(after, 4)).toEqual([
      { rank: 1, entrantId: 'ada' },
      { rank: 2, entrantId: 'ben' },
      { rank: 3, entrantId: 'dan' },
      { rank: 4, entrantId: 'eve' },
    ]);
  });

  it('a team Tournament of two rounds: its 4 teams of round 2, by team id (ruling 1427)', () => {
    const after = afterTwo([
      ['team-lyon', 2],
      ['team-nice', 1],
      ['team-paris', 2],
      ['team-metz', 2],
      ['team-caen', 2],
    ]);
    const teams = { ...after, rows: after.rows.map((row) => ({ ...row, kind: 'team' as const })) };
    expect(lastRoundSeeds(teams, 4)).toEqual([
      { rank: 1, entrantId: 'team-lyon' },
      { rank: 2, entrantId: 'team-paris' },
      { rank: 3, entrantId: 'team-metz' },
      { rank: 4, entrantId: 'team-caen' },
    ]);
  });

  it('one round: the overall rows as they are', () => {
    expect(
      lastRoundSeeds(oneRoundAfter(['a', 'b'], [{ poolId: 'p', ids: ['a', 'b'] }]), 2),
    ).toEqual([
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

/**
 * S2 part 3, Task 10: round 2 had levels. Ada, Ben, Cleo, Dan were Upper (Pool 5), Eve, Fay, Gus,
 * Hal Lower (Pool 6). One table puts Eve first. Ivy, cut after round 1, ranks above all under score
 * first. The bracket has 4 seats.
 */
describe('the bracket after a round with levels', () => {
  const UPPER = ['ada', 'ben', 'cleo', 'dan'];
  const LOWER = ['eve', 'fay', 'gus', 'hal'];
  const tieredAfter = (back: object, level: string[] = []): RankingAfter => {
    const ids = ['ivy', ...UPPER, ...LOWER];
    const base = oneRoundAfter(ids, [
      { poolId: 'pool-5', ids: UPPER },
      { poolId: 'pool-6', ids: LOWER },
    ]);
    const tierOf = (id: string): 'upper' | 'lower' => (UPPER.includes(id) ? 'upper' : 'lower');
    const rows = base.rows.map((row) => ({
      ...row,
      lastRound: row.entrantId === 'ivy' ? 1 : 2,
      levelWithAbove: level.includes(row.entrantId),
      ...(row.entrantId === 'ivy' ? {} : { tier: tierOf(row.entrantId) }),
    }));
    const common = ['ivy', 'eve', ...UPPER, 'fay', 'gus', 'hal'];
    const commonRows = common.map((id, i) => ({
      ...rows.find((r) => r.entrantId === id)!,
      rank: i + 1,
    }));
    return {
      ...base,
      format: {
        ...DEFAULT_FORMAT,
        poolRounds: 2,
        cuts: [{ goOn: 4, by: 'overall', tiers: { lower: null, back } }],
        ranking: 'score-first',
      } as RankingAfter['format'],
      phases: [R1, R2],
      round: 2,
      rows,
      commonRows,
      byPool: base.byPool.map((pool) => ({
        ...pool,
        tier: pool.poolId === 'pool-5' ? ('upper' as const) : ('lower' as const),
      })),
    };
  };
  const ids = (seeds: Array<{ entrantId: string }>) => seeds.map((seed) => seed.entrantId);

  it('places only: the Upper Fighters alone, never a Lower one, never Ivy', () => {
    const seeds = lastRoundSeeds(tieredAfter({ way: 'places' }), 6);
    expect(ids(seeds)).toEqual(UPPER);
    expect(seeds.map((seed) => seed.rank)).toEqual([1, 2, 3, 4]);
  });

  it('seats 2: the 2 best Upper, then the 2 best Lower at the last seeds, then the rest', () => {
    const seeds = lastRoundSeeds(tieredAfter({ way: 'seats', seats: 2 }), 4);
    expect(ids(seeds)).toEqual(['ada', 'ben', 'eve', 'fay', 'cleo', 'dan', 'gus', 'hal']);
  });

  it('one common table: its best 4, then the rest in its order', () => {
    const seeds = lastRoundSeeds(tieredAfter({ way: 'common' }), 4);
    expect(ids(seeds)).toEqual(['eve', 'ada', 'ben', 'cleo', 'dan', 'fay', 'gus', 'hal']);
  });

  it('a tie at a line never stops the fill: the seeds follow the order', () => {
    const seeds = lastRoundSeeds(tieredAfter({ way: 'seats', seats: 2 }, ['cleo']), 4);
    expect(ids(seeds).slice(0, 4)).toEqual(['ada', 'ben', 'eve', 'fay']);
  });

  it('by Pool place: places only reads the Upper Pools alone; one common table every Pool', () => {
    expect(lastRoundPools(tieredAfter({ way: 'places' })).map((pool) => pool.poolId)).toEqual([
      'pool-5',
    ]);
    expect(lastRoundPools(tieredAfter({ way: 'common' })).map((pool) => pool.poolId)).toEqual([
      'pool-5',
      'pool-6',
    ]);
  });

  /** The 4 seats, seeded overall, with `out` Fighters out since the bracket was made. */
  const seated = (back: object, out: string[]) =>
    ids(
      lastRoundSeating(
        tieredAfter(back),
        { seatCount: 4, seedingMode: 'overall', layout: { slots: [] } as unknown as SeedLayout },
        { madeWith: new Set(out), outBefore: new Set() },
      ).rankings,
    ).slice(0, 4);

  it('ruling 61: Eve, a Lower seat, withdraws: the next Lower Fighter takes it, not Cleo', () => {
    expect(seated({ way: 'seats', seats: 2 }, ['eve'])).toEqual(['ada', 'ben', 'fay', 'gus']);
  });

  it('ruling 61: Ben, an Upper seat, withdraws: the next Upper Fighter takes it, Lower stay last', () => {
    expect(seated({ way: 'seats', seats: 2 }, ['ben'])).toEqual(['ada', 'cleo', 'eve', 'fay']);
  });

  it('ruling 61: no Lower Fighter left, the Lower seats go to the next Upper ones', () => {
    expect(seated({ way: 'seats', seats: 2 }, LOWER)).toEqual(['ada', 'ben', 'cleo', 'dan']);
  });

  it('ruling 61: no Upper Fighter left, the Upper seats go to the best Lower ones', () => {
    expect(seated({ way: 'seats', seats: 2 }, UPPER)).toEqual(['eve', 'fay', 'gus', 'hal']);
  });

  it('ruling 1364 still holds: an out Fighter keeps her seat when nobody can take it', () => {
    const everyoneElse = ['cleo', 'dan', 'fay', 'gus', 'hal'];
    expect(seated({ way: 'seats', seats: 2 }, ['eve', ...everyoneElse])).toEqual([
      'ada',
      'ben',
      'eve',
      'fay',
    ]);
  });

  /** The round after Pool 6 (Lower) still has a bout to fight, or Pool 5 (Upper). */
  const openPool = (back: object, poolId: string) => {
    const after = tieredAfter(back);
    const byPool = after.byPool.map((pool) =>
      pool.poolId === poolId ? { ...pool, status: 'in_progress' as const } : pool,
    );
    return lastRoundGate({ ...after, byPool });
  };

  it('ruling 62: places only, the Upper Pools done and a Lower one open: the bracket can fill', () => {
    expect(openPool({ way: 'places' }, 'pool-6')).toBe('ready');
    expect(openPool({ way: 'places' }, 'pool-5')).toBe('not_finished');
  });

  it('ruling 62: seats or one common table still wait for the Lower Pools', () => {
    expect(openPool({ way: 'seats', seats: 2 }, 'pool-6')).toBe('not_finished');
    expect(openPool({ way: 'common' }, 'pool-6')).toBe('not_finished');
  });

  it('places only, and no Upper Pool is left: no pool data, not a bracket filled with nobody', () => {
    const withoutUpper = (back: object) => {
      const after = tieredAfter(back);
      return lastRoundGate({ ...after, byPool: after.byPool.filter((p) => p.tier === 'lower') });
    };
    expect(withoutUpper({ way: 'places' })).toBe('no_pool_data');
    // Seats and one common table take the Lower Fighters: their Pools are enough.
    expect(withoutUpper({ way: 'seats', seats: 2 })).toBe('ready');
    expect(withoutUpper({ way: 'common' })).toBe('ready');
  });

  it('refuses seats that fill the bracket, and seats seeded by Pool place (400, by code)', () => {
    const codeOf = (
      back: object,
      ask: { seatCount: number; seedingMode: 'overall' | 'by-pool-place' },
    ) =>
      (tiersSeatingRefusal(tieredAfter(back), ask)?.getResponse() as { code?: string } | undefined)
        ?.code;
    expect(codeOf({ way: 'seats', seats: 4 }, { seatCount: 4, seedingMode: 'overall' })).toBe(
      'lower_seats_fill_bracket',
    );
    expect(codeOf({ way: 'seats', seats: 2 }, { seatCount: 4, seedingMode: 'by-pool-place' })).toBe(
      'pool_place_with_lower_seats',
    );
    expect(
      codeOf({ way: 'seats', seats: 2 }, { seatCount: 4, seedingMode: 'overall' }),
    ).toBeUndefined();
    expect(
      codeOf({ way: 'places' }, { seatCount: 4, seedingMode: 'by-pool-place' }),
    ).toBeUndefined();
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
