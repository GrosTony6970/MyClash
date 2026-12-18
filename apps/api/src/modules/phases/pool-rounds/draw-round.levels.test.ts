/**
 * Draw pool round 2 with levels (`draw-round.service.ts`; S2 part 3). Round 1 is over: Ann, Ben, Cleo
 * and Dan, best first, in Pool 1. The format sends 2 on, into round 2's prepared Pool 2.
 */
import { describe, expect, it, vi } from 'vitest';
import { T, ASK, type World, preparedPool, world, codeOf } from './draw-round.fixtures';

// The message at the draw is `pool-round-notice.test.ts`'s: none is sent here.
vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

describe('a round with levels', () => {
  const TIERED: World = {
    tiers: { lower: null },
    prepared: [preparedPool(2, 'upper'), preparedPool(3, 'lower')],
  };

  it('draws each level into its own Pools, and stores who went where', async () => {
    const { service, writes } = world(TIERED);
    await service.drawRound(T, 2, ASK, 'u-1');
    const { writes: plan, draw } = writes[0]!;
    expect(plan.pools.map((pool) => [pool.poolId, pool.tier, [...pool.members!].sort()])).toEqual([
      ['pool-2', 'upper', ['ann', 'ben']],
      ['pool-3', 'lower', ['cleo', 'dan']],
    ]);
    expect(draw).toMatchObject({ tiers: { upper: ['ann', 'ben'], lower: ['cleo', 'dan'] } });
  });

  it('a prepared round without Lower Pools: 409 round_tiers_not_prepared, nothing written', async () => {
    const { service, writes } = world({ ...TIERED, prepared: [preparedPool(2, null)] });
    expect((await codeOf(service.drawRound(T, 2, ASK))).code).toBe('round_tiers_not_prepared');
    expect(writes).toEqual([]);
  });

  it('1 Lower Fighter left: no Pool of one; she is in the draw record', async () => {
    const { service, writes } = world({ ...TIERED, out: ['dan'] });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(writes[0]!.writes.removePools).toEqual(['pool-3']);
    expect(writes[0]!.draw).toMatchObject({ tiers: { upper: ['ann', 'ben'], lower: ['cleo'] } });
  });

  it('0 Lower Fighters: the Upper Pools only, the Lower Pool goes', async () => {
    const { service, writes } = world({ ...TIERED, out: ['cleo', 'dan'] });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(writes[0]!.writes.pools.map((pool) => pool.poolId)).toEqual(['pool-2']);
    expect(writes[0]!.writes.removePools).toEqual(['pool-3']);
  });

  it('the Upper tie, then the Lower tie, then the draw', async () => {
    // Ben, Cleo and Dan level: Upper takes one of Ben and Cleo, Lower one of those left.
    const w = { ...TIERED, tiers: { lower: 1 }, levels: ['cleo', 'dan'] };
    const first = await codeOf(world(w).service.drawRound(T, 2, ASK));
    expect(first).toMatchObject({ code: 'tie_at_cut' });
    expect(first.ties).toMatchObject([
      { into: 'upper', part: 0, places: 1, names: ['ben', 'cleo', 'dan'] },
    ]);
    const second = await codeOf(world(w).service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo']] }));
    expect(second.ties).toMatchObject([{ into: 'lower', part: 1, names: ['ben', 'dan'] }]);
    const { service, writes } = world(w);
    await service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo'], ['dan']] });
    expect(writes[0]!.draw).toMatchObject({
      tiers: { upper: ['ann', 'cleo'], lower: ['dan'] },
      tiePicks: [['cleo'], ['dan']],
    });
  });

  it('Upper drawn into fewer Pools than prepared: the Lower Pool keeps its bout', async () => {
    const prepared = [preparedPool(2, 'upper'), preparedPool(3, 'upper'), preparedPool(4, 'lower')];
    const { service, writes } = world({ ...TIERED, prepared });
    await service.drawRound(T, 2, ASK, 'u-1');
    const plan = writes[0]!.writes;
    expect(plan.removePools).toEqual(['pool-3']);
    const lower = plan.pools.find((pool) => pool.tier === 'lower')!;
    expect([lower.poolId, lower.name, lower.bouts[0]!.boutId]).toEqual(['pool-4', 'Pool 3', 'b4']);
  });
});
