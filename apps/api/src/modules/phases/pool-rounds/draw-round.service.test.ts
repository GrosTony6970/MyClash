/**
 * Draw pool round 2 (`draw-round.service.ts`; S2 part 2, Task 11). Round 1 is over: Ann, Ben, Cleo
 * and Dan, best first, in Pool 1. The format sends 2 on, into round 2's prepared Pool 2.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  seatWordsOf,
  tellRoundDrawnLater,
} from '../../notifications/event-handlers/pool-round-notice';
import { T, DRAWN_AT, ASK, world, codeOf } from './draw-round.fixtures';

// The message at the draw is `pool-round-notice.test.ts`'s: here, what the draw hands it.
const SEATED = new Map([['ann', { pool: 'Pool 2', piste: null, at: null }]]);
vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => SEATED),
  tellRoundDrawnLater: vi.fn(),
}));

describe('the draw of round 2', () => {
  it('writes the two who go on into Pool 2, in one write, and stores the draw', async () => {
    const { service, writes } = world();
    // Ruling 76: the warning at the draw rides in the answer; no programme here, so none.
    expect(await service.drawRound(T, 2, ASK, 'u-1')).toMatchObject({
      fighters: 2,
      round: 2,
      overBlock: null,
    });
    expect(writes).toHaveLength(1);
    const { writes: plan, draw, seen } = writes[0]!;
    expect(plan.pools[0]!.members!.sort()).toEqual(['ann', 'ben']);
    expect(plan.pools[0]!.bouts).toEqual([
      expect.objectContaining({ boutId: 'b1', label: 'L1-P2-M1' }),
    ]);
    expect(draw).toMatchObject({ how: 'balanced', field: ['ann', 'ben'], tiePicks: [] });
    expect(seen).toBeNull();
  });

  it('a field too small for the Pools prepared: fewer Pools, every Fighter seated', async () => {
    // Two Pools prepared, three go on: Pools of 2 and 1 would leave the third with no bout.
    const { service, writes } = world({ goOn: 3, twoPrepared: true });
    await service.drawRound(T, 2, ASK, 'u-1');
    const { writes: plan } = writes[0]!;
    expect(plan.pools.map((pool) => pool.members!.length)).toEqual([3]);
    expect(plan.removePools).toEqual(['pool-3']);
  });

  it('Ann and Ben met in round 1: the draw counts the repeated bout, never refuses it', async () => {
    const { service, writes } = world();
    expect((await service.drawRound(T, 2, ASK, 'u-1')).repeatedBouts).toBe(1);
    expect(writes[0]!.draw).toMatchObject({ repeatedBouts: 1 });
  });

  it('round 1 not over: 409 round_not_over, and nothing written', async () => {
    const { service, writes } = world({ roundOver: false });
    expect((await codeOf(service.drawRound(T, 2, ASK))).code).toBe('round_not_over');
    expect(writes).toEqual([]);
  });

  it('a tie at the cut waits for the pick, naming its Fighters; the pick decides', async () => {
    const waiting = await codeOf(world({ level: true }).service.drawRound(T, 2, ASK));
    expect(waiting.code).toBe('tie_at_cut');
    expect(waiting.ties).toEqual([
      expect.objectContaining({ places: 1, entrantIds: ['ben', 'cleo'], names: ['ben', 'cleo'] }),
    ]);
    const { service, writes } = world({ level: true });
    await service.drawRound(T, 2, { ...ASK, tiePicks: [['cleo']] });
    expect(writes[0]!.draw).toMatchObject({ field: ['ann', 'cleo'], tiePicks: [['cleo']] });
  });

  it('a pick that no longer fits: 409 tie_pick_stale', async () => {
    expect(
      (await codeOf(world().service.drawRound(T, 2, { ...ASK, tiePicks: [['dan']] }))).code,
    ).toBe('tie_pick_stale');
  });

  it('fewer still in than the places: everyone still in, no missing place named', async () => {
    // 3 go on, Dan withdrew: Ann, Ben and Cleo, in one Pool of 3.
    const { service, writes } = world({ goOn: 4, out: ['dan'] });
    expect((await service.drawRound(T, 2, ASK)).fighters).toBe(3);
    expect(writes[0]!.writes.pools[0]!.members!.sort()).toEqual(['ann', 'ben', 'cleo']);
  });

  it('nothing prepared: it prepares first, then draws', async () => {
    const { service, prepare } = world({ round2: null });
    await service.drawRound(T, 2, { ...ASK, poolCount: 1 }).catch(() => undefined);
    expect(prepare.prepareRound).toHaveBeenCalledWith(
      T,
      2,
      expect.objectContaining({ poolCount: 1 }),
    );
  });

  it('a round drawn already: 409, and a new draw names the drawn_at it read', async () => {
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    expect((await codeOf(world(drawn).service.drawRound(T, 2, ASK))).code).toBe(
      'round_already_drawn',
    );
    expect(
      (await codeOf(world().service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } })))
        .code,
    ).toBe('round_not_drawn');
    const { service, writes } = world(drawn);
    await service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    expect(writes[0]!.seen).toBe(DRAWN_AT);
  });

  it('each answer of the write is its 409; a stale plan is made again, three times at most', async () => {
    const code = async (answers: string[]) =>
      (await codeOf(world({ answers }).service.drawRound(T, 2, ASK))).code;
    expect(await code(['already_drawn'])).toBe('round_already_drawn');
    expect(await code(['not_over'])).toBe('round_not_over');
    expect(await code(['count_changed'])).toBe('scored_bouts_would_be_discarded');
    expect(await code(['stale', 'stale', 'stale'])).toBe('round_changed_meanwhile');
    const again = world({ answers: ['stale', 'done'] });
    await again.service.drawRound(T, 2, ASK);
    expect(again.writes).toHaveLength(2);
  });

  it('a new draw tells the authors of the requests its bouts took, only once it is done', async () => {
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    const refused = world({ ...drawn, answers: ['count_changed'] });
    await refused.service
      .drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } })
      .catch(() => undefined);
    expect(refused.frozen.recordDeletedWithBouts).not.toHaveBeenCalled();
    const done = world(drawn);
    await done.service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    expect(done.frozen.pendingEditsOf).toHaveBeenCalledWith(['b1']);
    expect(done.frozen.recordDeletedWithBouts).toHaveBeenCalledWith(
      [{ id: 'req-1', requested_by_user_id: 'u-9' }],
      'u-1',
    );
  });

  it('each Fighter is told once the round is drawn: anew after a new draw, nothing after a refusal', async () => {
    const told = vi.mocked(tellRoundDrawnLater);
    told.mockClear();
    await world().service.drawRound(T, 2, ASK, 'u-1');
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', null]]);
    expect(seatWordsOf).not.toHaveBeenCalled();

    told.mockClear();
    const drawn = { round2: { drawn_at: DRAWN_AT } };
    await world(drawn).service.drawRound(T, 2, { ...ASK, again: { drawnAt: DRAWN_AT } }, 'u-1');
    // Who sat where before the new draw: only those it moves are told again.
    expect(vi.mocked(seatWordsOf).mock.calls.map(([, phase]) => phase)).toEqual(['r2']);
    expect(told.mock.calls.map(([, phase, before]) => [phase, before])).toEqual([['r2', SEATED]]);

    told.mockClear();
    await world({ answers: ['already_drawn'] })
      .service.drawRound(T, 2, ASK)
      .catch(() => undefined);
    expect(told).not.toHaveBeenCalled();
  });
});

/**
 * S2 part 3, Task 7: after round 1, 2 go Upper (Ann, Ben), the others Lower (Cleo, Dan). Round 2 is
 * prepared as Pool 2 Upper and Pool 3 Lower.
 */
