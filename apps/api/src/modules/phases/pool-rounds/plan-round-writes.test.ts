/**
 * The plan of a pool round's writes (`plan-round-writes.ts`; S2 part 2, Task 10). Round 2 starts
 * at Pool 5, after round 1's Pools 1 to 4.
 */
import { describe, expect, it } from 'vitest';
import { bergerSchedule } from '@myclash/rules/scheduling';
import type { PoolTier } from '@myclash/types/tournament-format';
import { planRoundWrites, planTierWrites, type RoundPool } from './plan-round-writes';

/** A prepared Pool of `size` Fighters, numbered `number`, with its bouts. */
function prepared(
  number: number,
  size: number,
  name = `Pool ${number}`,
  tier: PoolTier | null = null,
): RoundPool {
  return {
    poolId: `pool-${number}`,
    name,
    sortOrder: number - 1,
    tier,
    bouts: bergerSchedule(size, { liceLabel: '1', poolLabel: String(number) }).map((bout, i) => ({
      boutId: `p${number}-b${i + 1}`,
      label: bout.label,
    })),
  };
}

const sizes = (...list: number[]) => list.map((size) => ({ size, entrantIds: null, tier: null }));

describe('planRoundWrites', () => {
  it('the same sizes: every Pool and bout kept, nothing written but what is there', () => {
    const now = [prepared(5, 6), prepared(6, 6)];
    const plan = planRoundWrites(now, sizes(6, 6), 5);
    expect(plan.removePools).toEqual([]);
    expect(plan.pools.map((p) => p.poolId)).toEqual(['pool-5', 'pool-6']);
    expect(plan.pools.every((p) => p.removeBouts.length === 0)).toBe(true);
    expect(plan.pools[0]!.bouts).toEqual(now[0]!.bouts);
    expect(plan.plannedBouts).toHaveLength(30);
  });

  it('one Fighter less in Pool 6: its last bouts go, the others keep their ids', () => {
    const plan = planRoundWrites([prepared(5, 6), prepared(6, 6)], sizes(6, 5), 5);
    const six = plan.pools[1]!;
    expect(six.bouts).toHaveLength(10);
    expect(six.bouts.every((bout) => bout.boutId !== null)).toBe(true);
    expect(six.removeBouts).toEqual(['p6-b11', 'p6-b12', 'p6-b13', 'p6-b14', 'p6-b15']);
  });

  it('a bout with no number is the one that goes: the numbered bouts keep their places', () => {
    const drawn = prepared(5, 3);
    const extra = { ...drawn, bouts: [{ boutId: 'p5-extra', label: '' }, ...drawn.bouts] };
    const [five] = planRoundWrites([extra], sizes(3), 5).pools;
    expect(five!.bouts.map((bout) => bout.boutId)).toEqual(['p5-b1', 'p5-b2', 'p5-b3']);
    expect(five!.removeBouts).toEqual(['p5-extra']);
  });

  it('4 to 5 Fighters: one bout added, and every label written again, M01 to M10', () => {
    const plan = planRoundWrites([prepared(5, 4)], sizes(5), 5);
    const five = plan.pools[0]!;
    expect(five.bouts.map((bout) => bout.label)).toEqual(
      Array.from({ length: 10 }, (_, i) => `L1-P5-M${String(i + 1).padStart(2, '0')}`),
    );
    expect(five.bouts.filter((bout) => bout.boutId === null)).toHaveLength(4);
    // The six bouts of before keep their ids (their pistes, times and referees).
    expect(five.bouts.slice(0, 6).map((bout) => bout.boutId)).toEqual(
      Array.from({ length: 6 }, (_, i) => `p5-b${i + 1}`),
    );
  });

  it('a Pool less: the last one goes, with its bouts', () => {
    const plan = planRoundWrites([prepared(5, 6), prepared(6, 6), prepared(7, 6)], sizes(9, 9), 5);
    expect(plan.removePools).toEqual(['pool-7']);
    expect(plan.pools.map((p) => p.poolId)).toEqual(['pool-5', 'pool-6']);
  });

  it('a Pool more: it takes the next number, and a name typed by hand stays', () => {
    const plan = planRoundWrites([prepared(5, 4, 'Final pool')], sizes(4, 4), 5);
    expect(plan.pools.map((p) => [p.poolId, p.name, p.sortOrder])).toEqual([
      ['pool-5', 'Final pool', 4],
      [null, 'Pool 6', 5],
    ]);
    expect(plan.pools[1]!.bouts.every((bout) => bout.boutId === null)).toBe(true);
  });

  it('the round moved after round 1 lost a Pool: the numbers follow', () => {
    const plan = planRoundWrites([prepared(5, 4)], sizes(4), 4);
    expect(plan.pools[0]).toMatchObject({ name: 'Pool 4', sortOrder: 3 });
    expect(plan.pools[0]!.bouts[0]!.label).toBe('L1-P4-M1');
  });

  it('a draw writes the seats, and each bout takes its Berger pair, home red, away blue', () => {
    const plan = planRoundWrites(
      [prepared(5, 3)],
      [{ size: 3, entrantIds: ['ann', 'bob', 'cy'], tier: null }],
      5,
    );
    const pool = plan.pools[0]!;
    expect(pool.members).toEqual(['ann', 'bob', 'cy']);
    const pairs = bergerSchedule(3, { liceLabel: '1', poolLabel: '5' });
    const seats = ['ann', 'bob', 'cy'];
    expect(pool.bouts).toEqual(
      pairs.map((pair, i) => ({
        boutId: `p5-b${i + 1}`,
        label: pair.label,
        red: seats[pair.homeIndex],
        blue: seats[pair.awayIndex],
      })),
    );
    // A preparation writes no seat.
    expect(planRoundWrites([prepared(5, 3)], sizes(3), 5).pools[0]!.members).toBeNull();
  });

  it('a Pool that would hold fewer than 2 goes', () => {
    const plan = planRoundWrites([prepared(5, 4), prepared(6, 4)], sizes(4, 1), 5);
    expect(plan.removePools).toEqual(['pool-6']);
  });

  // S2 part 3: a Pool stores its level (0320).
  it("writes each Pool's tier", () => {
    const targets = [
      { size: 4, entrantIds: null, tier: 'upper' as const },
      { size: 4, entrantIds: null, tier: 'lower' as const },
    ];
    expect(planRoundWrites([], targets, 5).pools.map((p) => p.tier)).toEqual(['upper', 'lower']);
  });
});

/**
 * Each level against its own prepared Pools (S2 part 3, Task 4; cold review pass 2): Marie
 * prepared Pools 5 and 6 Upper, 7 and 8 Lower. Withdrawals leave the Upper level one Pool.
 */
describe('planTierWrites', () => {
  const NOW = [
    prepared(5, 4, 'Pool 5', 'upper'),
    prepared(6, 4, 'Pool 6', 'upper'),
    prepared(7, 4, 'Pool 7', 'lower'),
    prepared(8, 4, 'Pool 8', 'lower'),
  ];
  const target = (size: number, tier: PoolTier) => ({ size, entrantIds: null, tier });

  it('Upper into 1 Pool: Pool 6 goes, Pools 7 and 8 keep their bouts and become 6 and 7', () => {
    const plan = planTierWrites(
      NOW,
      [target(5, 'upper'), target(4, 'lower'), target(4, 'lower')],
      5,
    );
    expect(plan.removePools).toEqual(['pool-6']);
    expect(plan.pools.map((p) => [p.poolId, p.name, p.tier])).toEqual([
      ['pool-5', 'Pool 5', 'upper'],
      ['pool-7', 'Pool 6', 'lower'],
      ['pool-8', 'Pool 7', 'lower'],
    ]);
    // Pool 7, now 6, keeps its bouts (their pistes, times and referees), relabelled.
    expect(plan.pools[1]!.bouts.map((b) => b.boutId)).toEqual(NOW[2]!.bouts.map((b) => b.boutId));
    expect(plan.pools[1]!.bouts[0]!.label).toMatch(/^L1-P6-/);
    // The plan names the whole round, so the writer's `stale` check holds.
    expect(plan.plannedPools).toEqual(['pool-5', 'pool-6', 'pool-7', 'pool-8']);
    expect(plan.plannedBouts).toHaveLength(24);
  });

  it('a Pool prepared before the levels counts as Upper (pass 3)', () => {
    const now = [prepared(5, 4), prepared(6, 4)];
    const plan = planTierWrites(now, [target(4, 'upper'), target(4, 'lower')], 5);
    expect(plan.pools.map((p) => [p.poolId, p.tier])).toEqual([
      ['pool-5', 'upper'],
      [null, 'lower'],
    ]);
    expect(plan.removePools).toEqual(['pool-6']);
    expect(plan.plannedPools).toEqual(['pool-5', 'pool-6']);
  });

  it('a round without levels plans as planRoundWrites', () => {
    const now = [prepared(5, 6), prepared(6, 6)];
    expect(planTierWrites(now, sizes(6, 5), 5)).toEqual(planRoundWrites(now, sizes(6, 5), 5));
  });
});
