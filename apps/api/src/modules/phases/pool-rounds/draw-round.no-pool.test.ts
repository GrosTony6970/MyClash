/**
 * A draw that would leave the round, or its Upper level, without a Pool (`assertLeavesAPool`,
 * `draw-into.ts`). Round 1 is over: Ann, Ben, Cleo and Dan, best first. Everybody but Ann withdrew:
 * round 2 drawn with her alone was marked drawn with no Pool and no bout, so it was never over and the
 * bracket never opened.
 */
import { describe, expect, it, vi } from 'vitest';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { ASK, DRAWN_AT, T, type World, codeOf, preparedPool, world } from './draw-round.fixtures';
import { drawDb, entrantIds, expectNothingSent } from './round-checks.fixtures';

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

    it('Ann alone, so the Upper level has no Pool: 409, in its words', async () => {
      const w = { tiers: { lower: null }, prepared, out: ALL_BUT_ANN };
      expect(await refusalWithNoWrite(w)).toEqual({
        code: 'draw_leaves_no_pool',
        message:
          'The Upper level of pool round 2 would have no Pool: a Pool needs at least 2 Fighters.',
      });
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

/**
 * Three rounds, levels after rounds 1 and 2, "places only": round 3's Upper level comes from round
 * 2's Upper Fighters alone. Round 2 is over, `e-01` to `e-04` Upper and `e-05` to `e-08` Lower.
 */
describe('round 3 after a round 2 with levels, places only', () => {
  const tiers = { lower: 4, back: { way: 'places' } };
  const roundThree = (out: string[]) => {
    const w = drawDb({
      entrants: 8,
      out,
      cuts: [
        { goOn: 4, by: 'overall', tiers },
        { goOn: 4, by: 'overall', tiers },
      ],
      round2: {
        pools: [
          { number: 5, size: 4, tier: 'upper' },
          { number: 6, size: 4, tier: 'lower' },
        ],
        drawnAt: DRAWN_AT,
      },
      round3: [
        { number: 7, size: 4, tier: 'upper' },
        { number: 8, size: 4, tier: 'lower' },
      ],
    });
    const ids = entrantIds(8);
    const after = oneRoundAfter(ids, []);
    const rows = after.rows.map((row, i) => ({
      ...row,
      lastRound: 2 as const,
      tier: i < 4 ? ('upper' as const) : ('lower' as const),
    }));
    w.rankingAfter.mockResolvedValue({ ...after, round: 2, rows, roundOver: true });
    return w;
  };

  it('three of the four Upper withdrew: 409, and the Lower Pool is not drawn without `e-01`', async () => {
    const { draw, db } = roundThree(['e-02', 'e-03', 'e-04']);
    for (const ask of [draw.checkDraw(T, 3, ASK), draw.drawRound(T, 3, ASK, 'u-1')]) {
      expect((await codeOf(ask)).code).toBe('draw_leaves_no_pool');
    }
    expectNothingSent(db);
  });

  it('two Upper left: drawn, each level into its own Pool', async () => {
    const { draw, sent } = roundThree(['e-03', 'e-04']);
    await draw.drawRound(T, 3, ASK, 'u-1');
    expect(sent.draws[0]!.tiers).toEqual({
      upper: ['e-01', 'e-02'],
      lower: ['e-05', 'e-06', 'e-07', 'e-08'],
    });
  });
});
