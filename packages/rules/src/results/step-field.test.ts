/**
 * Who goes where after a pool round with levels (`step-field.ts`; S2 part 3, Task 3).
 *
 * The story: round 2 had 12 Fighters, ranked 1 to 12. Fighters 1-6 were Upper (Pools U1, U2),
 * 7-12 Lower (Pools L1, L2). Two Fighters cut after round 1 (x1, x2) are in the ranking too.
 */
import { describe, expect, it } from 'vitest';
import type { PoolTier } from '../pool-rounds';
import { stepField, type StepInput } from './step-field';
import { PickDoesNotFit, whoGoesOn } from './who-goes-on';

type Row = { entrantId: string; rank: number; levelWithAbove: boolean; tier?: PoolTier };

const f = (n: number) => `f${n}`;
const tierOf = (n: number): PoolTier => (n <= 6 ? 'upper' : 'lower');

/** The round's 12 by rank, then x1 and x2; `level` names the rows level with the row above. */
function orderOf(level: number[] = []): Row[] {
  const rows: Row[] = Array.from({ length: 12 }, (_, i) => ({
    entrantId: f(i + 1),
    rank: i + 1,
    levelWithAbove: level.includes(i + 1),
    tier: tierOf(i + 1),
  }));
  return [
    ...rows,
    { entrantId: 'x1', rank: 13, levelWithAbove: false },
    { entrantId: 'x2', rank: 14, levelWithAbove: false },
  ];
}

const pool = (poolId: string, tier: PoolTier, members: number[], level: number[] = []) => ({
  poolId,
  tier,
  rows: members.map((n) => ({ entrantId: f(n), levelWithAbove: level.includes(n) })),
});

const POOLS = [
  pool('U1', 'upper', [1, 3, 5]),
  pool('U2', 'upper', [2, 4, 6]),
  pool('L1', 'lower', [7, 9, 11]),
  pool('L2', 'lower', [8, 10, 12]),
];

const input = (over: Partial<StepInput>): StepInput => ({
  order: orderOf(),
  commonOrder: orderOf(),
  byPool: POOLS,
  back: { way: 'places' },
  next: { goOn: 4, by: 'overall' },
  out: new Set(['x1', 'x2']),
  ...over,
});

const ids = (...n: number[]) => n.map(f);

describe('the round has no levels', () => {
  it('reads as whoGoesOn', () => {
    const order = orderOf().map(({ tier: _tier, ...row }) => row);
    const byPool = POOLS.map((p) => ({ ...p, tier: null }));
    const field = stepField(
      input({ order, byPool, back: null, next: { goOn: 5, by: 'by-pool-place' } }),
    );
    const plain = whoGoesOn({
      order,
      byPool,
      cut: { goOn: 5, by: 'by-pool-place', tiers: null },
      out: new Set(['x1', 'x2']),
    });
    expect(field.upper).toEqual(plain.entrantIds);
    expect(field.parts.map((p) => p.goOn)).toEqual([plain]);
  });

  it('rows cut earlier stay in the order: no phantom tie', () => {
    // x1 sits between f4 and f5 and is not level with f4; f5 is level with x1 alone.
    const order: Row[] = [
      ...orderOf().slice(0, 4),
      { entrantId: 'x1', rank: 5, levelWithAbove: false },
      { ...orderOf()[4]!, rank: 6, levelWithAbove: true },
      ...orderOf()
        .slice(5, 12)
        .map((row) => ({ ...row, rank: row.rank + 1 })),
    ].map(({ tier: _tier, ...row }) => row);
    const field = stepField(input({ order, commonOrder: order, back: null, out: new Set(['x1']) }));
    expect(field.waiting).toBeNull();
    expect(field.upper).toEqual(ids(1, 2, 3, 4));
  });
});

describe('each way back', () => {
  it('places: only Upper Fighters go on, even when the next step wants more', () => {
    expect(stepField(input({ next: { goOn: 8, by: 'overall' } })).upper).toEqual(
      ids(1, 2, 3, 4, 5, 6),
    );
  });

  it('places by Pool place: the Upper Pools alone, never a Lower winner', () => {
    // U1 [1, 3, 5], U2 [2, 4, 6]: places 1 and 2 of the Upper Pools.
    const field = stepField(input({ next: { goOn: 4, by: 'by-pool-place' } }));
    expect(field.upper).toEqual(ids(1, 2, 3, 4));
    expect(field.parts[0]?.goOn.poolPlaces).toEqual({ whole: 2, shared: null });
  });

  it('seats 2: the 4 best Upper, then the 2 best Lower', () => {
    const field = stepField(
      input({ back: { way: 'seats', seats: 2 }, next: { goOn: 6, by: 'overall' } }),
    );
    expect(field.upper).toEqual(ids(1, 2, 3, 4, 7, 8));
    expect(field.parts.map((p) => p.from)).toEqual(['upper', 'lower']);
  });

  it('seats 2 with 1 Lower still in: the spare seat goes to the next Upper (call 4)', () => {
    const out = new Set(['x1', 'x2', ...ids(8, 9, 10, 11, 12)]);
    const field = stepField(
      input({ back: { way: 'seats', seats: 2 }, next: { goOn: 6, by: 'overall' }, out }),
    );
    expect(field.upper).toEqual(ids(1, 2, 3, 4, 5, 7));
  });

  it('seats 2 with 3 Upper still in: the spare seats go to Lower (call 4)', () => {
    const out = new Set(['x1', 'x2', ...ids(4, 5, 6)]);
    const field = stepField(
      input({ back: { way: 'seats', seats: 2 }, next: { goOn: 6, by: 'overall' }, out }),
    );
    expect(field.upper).toEqual(ids(1, 2, 3, 7, 8, 9));
  });

  it('common: the best of one table', () => {
    const commonOrder = [orderOf()[6]!, ...orderOf().filter((r) => r.entrantId !== 'f7')].map(
      (row, i) => ({ ...row, rank: i + 1 }),
    );
    const field = stepField(input({ back: { way: 'common' }, commonOrder }));
    expect(field.upper).toEqual(ids(7, 1, 2, 3));
  });
});

describe("the next step's Lower level", () => {
  it('Lower null: everyone not taken, Upper left first', () => {
    const field = stepField(input({ next: { goOn: 4, by: 'overall', lower: null } }));
    expect(field.upper).toEqual(ids(1, 2, 3, 4));
    expect(field.lower).toEqual(ids(5, 6, 7, 8, 9, 10, 11, 12));
  });

  it('a part with no seat is not read: no line, no pick of its own', () => {
    // Lower 2 is filled by the 2 Upper Fighters left: the Lower Fighters' part has 0 seats.
    const field = stepField(input({ next: { goOn: 4, by: 'overall', lower: 2 } }));
    expect(field.lower).toEqual(ids(5, 6));
    expect(field.parts.map((p) => [p.into, p.from])).toEqual([
      ['upper', 'upper'],
      ['lower', 'upper'],
    ]);
  });

  it('Lower 3: the Upper left, then the best Lower', () => {
    const field = stepField(input({ next: { goOn: 4, by: 'overall', lower: 3 } }));
    expect(field.lower).toEqual(ids(5, 6, 7));
  });

  it('Lower 3 by Pool place: places close up over the Fighters taken', () => {
    // No levels in the round, four Pools: Upper 4 by Pool place takes each Pool's winner (f1, f2,
    // f7, f8). The Lower level reads every Pool with those four out, so each Pool's places close
    // up: f3, f4, f9, f10 are now first, and the 3 seats go to the best of them by the ranking.
    const order = orderOf().map(({ tier: _tier, ...row }) => row);
    const byPool = POOLS.map((p) => ({ ...p, tier: null }));
    const field = stepField(
      input({ order, byPool, back: null, next: { goOn: 4, by: 'by-pool-place', lower: 3 } }),
    );
    expect(field.upper).toEqual(ids(1, 2, 7, 8));
    expect(field.lower).toEqual(ids(3, 4, 9));
  });
});

describe('ties, line by line (call 3)', () => {
  // f4 and f5 level at the Upper line; f7 and f8 level at the Lower line (Lower 3 takes 5, 6, 7).
  const tied = () => input({ order: orderOf([5, 8]), next: { goOn: 4, by: 'overall', lower: 3 } });

  it('a tie at the Upper line waits; the Lower line is not read', () => {
    const field = stepField(tied());
    expect(field.waiting).toMatchObject({ part: 0, into: 'upper' });
    expect(field.waiting?.ties[0]?.entrantIds).toEqual(ids(4, 5));
    expect(field.parts).toHaveLength(1);
    expect(field.upper).toEqual([]);
  });

  it("with its pick, the Lower line's tie waits", () => {
    const field = stepField({ ...tied(), picks: [[f(5)]] });
    expect(field.waiting).toMatchObject({ into: 'lower' });
    expect(field.waiting?.ties[0]?.entrantIds).toEqual(ids(7, 8));
  });

  it('both picks: Upper takes f5 over f4, and f4 goes Lower', () => {
    const lowerPart = stepField({ ...tied(), picks: [[f(5)]] }).waiting!.part;
    const picks = Array.from({ length: lowerPart + 1 }, (_, i) =>
      i === 0 ? [f(5)] : i === lowerPart ? [f(8)] : [],
    );
    const field = stepField({ ...tied(), picks });
    expect(field.waiting).toBeNull();
    expect(field.upper).toEqual(ids(1, 2, 3, 5));
    expect(field.lower).toEqual(ids(4, 6, 8));
  });

  it('a pick for a part with no tie throws PickDoesNotFit', () => {
    expect(() => stepField(input({ picks: [[f(1)]] }))).toThrow(PickDoesNotFit);
  });

  it('wait false: every tie takes the order', () => {
    const field = stepField({ ...tied(), wait: false });
    expect(field.waiting).toBeNull();
    expect(field.upper).toEqual(ids(1, 2, 3, 4));
    expect(field.lower).toEqual(ids(5, 6, 7));
  });
});

it('a Fighter out keeps her rank and goes nowhere', () => {
  const field = stepField(
    input({ out: new Set(['x1', 'x2', f(2)]), next: { goOn: 4, by: 'overall', lower: null } }),
  );
  expect(field.upper).toEqual(ids(1, 3, 4, 5));
  expect([...field.upper, ...field.lower]).not.toContain(f(2));
});
