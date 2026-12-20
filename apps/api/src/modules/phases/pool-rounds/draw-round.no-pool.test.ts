/**
 * A draw that would leave no Pool at all (`assertLeavesAPool`, `draw-into.ts`). Round 1 is over: Ann,
 * Ben, Cleo and Dan, best first. Everybody but Ann withdrew: round 2 drawn with her alone was marked
 * drawn with no Pool and no bout, so it was never over and the bracket never opened.
 */
import { describe, expect, it, vi } from 'vitest';
import { ASK, DRAWN_AT, T, type World, codeOf, preparedPool, world } from './draw-round.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

/** The refusal of a draw that wrote nothing: no database function called, nothing prepared. */
async function refusalWithNoWrite(w: World, again = false) {
  const { service, prepare, supabase } = world(w);
  const ask = again ? { ...ASK, again: { drawnAt: DRAWN_AT } } : ASK;
  const refusal = await codeOf(service.drawRound(T, 2, ask, 'u-1'));
  expect(prepare.prepareRound).not.toHaveBeenCalled();
  expect(supabase.rpc).not.toHaveBeenCalled();
  expect(supabase.writes).toEqual([]);
  return refusal;
}

const ALL_BUT_ANN = ['ben', 'cleo', 'dan'];

describe('a draw that leaves no Pool', () => {
  it('one Fighter goes on into a prepared round: 409, in the words of Fighters', async () => {
    expect(await refusalWithNoWrite({ out: ALL_BUT_ANN })).toEqual({
      code: 'draw_leaves_no_pool',
      message: 'Pool round 2 would have no Pool: a Pool needs at least 2 Fighters.',
    });
  });

  it('nobody goes on: the same 409', async () => {
    expect((await refusalWithNoWrite({ out: ['ann', ...ALL_BUT_ANN] })).code).toBe(
      'draw_leaves_no_pool',
    );
  });

  it('nothing prepared: refused before the draw prepares the round', async () => {
    const refusal = await refusalWithNoWrite({ out: ALL_BUT_ANN, round2: null });
    expect(refusal.code).toBe('draw_leaves_no_pool');
  });

  it('a new draw of a drawn round: the round keeps its Pools', async () => {
    const drawn = { out: ALL_BUT_ANN, round2: { drawn_at: DRAWN_AT } };
    expect((await refusalWithNoWrite(drawn, true)).code).toBe('draw_leaves_no_pool');
  });

  it('a team Tournament: the same 409, in the words of teams', async () => {
    expect(await refusalWithNoWrite({ out: ALL_BUT_ANN, kind: 'team' })).toEqual({
      code: 'draw_leaves_no_pool',
      message: 'Pool round 2 would have no Pool: a Pool needs at least 2 teams.',
    });
  });

  describe('with levels', () => {
    const prepared = [preparedPool(2, 'upper'), preparedPool(3, 'lower')];

    it('one Upper and one Lower: 2 go on and no Pool is left, so 409', async () => {
      const refusal = await refusalWithNoWrite({ goOn: 1, tiers: { lower: 1 }, prepared });
      expect(refusal.code).toBe('draw_leaves_no_pool');
    });

    it('one Upper beside three Lower: drawn, the Lower Pool alone', async () => {
      const { service, writes } = world({ goOn: 1, tiers: { lower: null }, prepared });
      await service.drawRound(T, 2, ASK, 'u-1');
      expect(writes[0]!.writes.pools.map((pool) => [pool.tier, pool.members!.length])).toEqual([
        ['lower', 3],
      ]);
    });

    it.each([
      ['one Lower', ['dan']],
      ['no Lower', ['cleo', 'dan']],
    ])('two Upper beside %s: drawn, the Upper Pool alone', async (_name, out) => {
      const { service, writes } = world({ tiers: { lower: null }, prepared, out });
      await service.drawRound(T, 2, ASK, 'u-1');
      expect(writes[0]!.writes.pools.map((pool) => [pool.tier, pool.members!.length])).toEqual([
        ['upper', 2],
      ]);
    });
  });
});
