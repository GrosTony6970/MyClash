import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, queriedTables } from '../../common/testing/supabase-chain';
import type { PoolStandingsService } from '../pool-standings/pool-standings.service';
import type { SupabaseService } from '../supabase/supabase.service';
import type { GenerateSwissDto } from './dto/swiss.dto';
import { SwissSeedingService } from './swiss-seeding.service';

/** Round-1 order read from a finished pool phase (`by-pool-rank`), and its refusals. */

const as = (supabase: { service: unknown }): SupabaseService =>
  supabase as unknown as SupabaseService;

/** What a refusal sends: its `code`, its English `message`, and any numbers it carries. */
const refusalOf = (work: Promise<unknown>) =>
  work.catch((error: BadRequestException) => error.getResponse());

/** A Pool as the standings give it: its Fighters in the order they finished. */
const pool = (poolId: string, finishers: string[]) => ({
  poolId,
  rows: finishers.map((entrantId, i) => ({ rank: i + 1, entrantId })),
});

const build = (supabase: { service: unknown }, pools = [pool('p1', ['a1'])]) => {
  const getPoolStandings = vi.fn().mockResolvedValue({ pools });
  const standings = { getPoolStandings } as unknown as PoolStandingsService;
  return { getPoolStandings, service: new SwissSeedingService(as(supabase), standings) };
};

const STILL_IN = new Set(['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);

describe('rankFromCompletedPools', () => {
  /**
   * A finished pool phase of t1, alongside the rows a wider read would take:
   * this tournament's BRACKET phase, another tournament's pool phase, and an
   * open bout belonging to neither.
   */
  const completedPool = {
    phases: {
      rows: [
        { id: 'bracket-1', tournament_id: 't1', type: 'single_elim', status: 'pending' },
        { id: 'pool-1', tournament_id: 't1', type: 'pool', status: 'completed' },
        { id: 'pool-9', tournament_id: 't9', type: 'pool', status: 'completed' },
      ],
    },
    matches: {
      rows: [
        { id: 'm1', phase_id: 'pool-1', status: 'completed' },
        // Still being fought, and in another phase. Counted here it would
        // refuse a draw the pool phase is actually ready for.
        { id: 'm-open', phase_id: 'bracket-1', status: 'in_progress' },
      ],
    },
  };

  it.each(['phases', 'matches'])(
    'a failed read of %s is a fault, never a refusal or an empty order (ruling 1162)',
    async (table) => {
      quietFailedCalls();
      const supabase = mockSupabase({
        ...completedPool,
        [table]: { data: null, error: { code: '', message: 'TypeError: fetch failed' } },
      });
      await expect(
        build(supabase).service.rankFromCompletedPools('t1', null, STILL_IN),
      ).rejects.toEqual(new OwnWordsError(`the read of ${table}: no code`));
    },
  );

  it('a failed read of the standings is a fault too, never an empty order', async () => {
    const { service, getPoolStandings } = build(mockSupabase(completedPool));
    getPoolStandings.mockRejectedValue(new OwnWordsError('the read of exchanges: no code'));
    await expect(service.rankFromCompletedPools('t1', null, STILL_IN)).rejects.toEqual(
      new OwnWordsError('the read of exchanges: no code'),
    );
  });

  it('a failed read of the weapon is a fault, never "0% rated"', async () => {
    quietFailedCalls();
    const supabase = mockSupabase({
      tournaments: { data: null, error: { code: '', message: 'TypeError: fetch failed' } },
    });
    await expect(build(supabase).service.ratingsFor('t1', [])).rejects.toEqual(
      new OwnWordsError('the read of tournaments: no code'),
    );
  });

  it('refuses when the tournament has no pool phase', async () => {
    // A pool phase exists, but it belongs to another tournament.
    const supabase = mockSupabase({
      phases: { rows: [{ id: 'pool-9', tournament_id: 't9', type: 'pool', status: 'completed' }] },
    });
    const work = build(supabase).service.rankFromCompletedPools('t1', null, STILL_IN);
    expect(await refusalOf(work)).toMatchObject({
      code: 'pool_phase_missing',
      message: expect.stringMatching(/needs a pool phase/),
    });
  });

  it('refuses a source phase that is not a pool phase of this tournament, with one answer', async () => {
    // pool-9 is complete: read, it would seed t1's Swiss with another
    // tournament's fighters. The same 400 tells the caller no id exists elsewhere.
    // bracket-1 is t1's own, but a bracket has no Pool places to read.
    const supabase = mockSupabase({
      phases: completedPool.phases,
      matches: {
        rows: [
          { id: 'm9', phase_id: 'pool-9', status: 'completed' },
          { id: 'mb', phase_id: 'bracket-1', status: 'completed' },
        ],
      },
    });
    const answers: unknown[] = [];
    for (const named of ['pool-9', 'no-such-phase', 'bracket-1']) {
      const refusal = await build(supabase)
        .service.rankFromCompletedPools('t1', named, STILL_IN)
        .catch((error: unknown) => error);
      expect(refusal).toBeInstanceOf(BadRequestException);
      answers.push((refusal as BadRequestException).getResponse());
    }
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
  });

  it('refuses when the pool phase has no bouts at all', async () => {
    const supabase = mockSupabase({ ...completedPool, matches: { rows: [] } });
    await expect(
      build(supabase).service.rankFromCompletedPools('t1', null, STILL_IN),
    ).rejects.toThrow(/needs the pool phase to be complete/);
  });

  it('refuses while any bout is still open', async () => {
    const supabase = mockSupabase({
      ...completedPool,
      matches: {
        rows: [
          { id: 'm1', phase_id: 'pool-1', status: 'completed' },
          { id: 'm2', phase_id: 'pool-1', status: 'in_progress' },
        ],
      },
    });
    const work = build(supabase).service.rankFromCompletedPools('t1', null, STILL_IN);
    expect(await refusalOf(work)).toMatchObject({
      code: 'pool_phase_open',
      message: expect.stringMatching(/some bouts are still open/),
    });
  });

  it('follows the places of the Pool standings, never the seats of the draw', async () => {
    // The fault this replaced: the order came from `pool_members.seed`, the seat a Fighter drew.
    // Here every seat is the reverse of the place, so reading the seats gives another order.
    const supabase = mockSupabase({
      ...completedPool,
      pool_members: {
        rows: ['a3', 'a2', 'a1', 'b3', 'b2', 'b1'].map((id, i) => ({
          registration_id: id,
          seed: (i % 3) + 1,
          'pools.phase_id': 'pool-1',
          pools: { sort_order: i < 3 ? 0 : 1, phase_id: 'pool-1' },
        })),
      },
    });
    const { service, getPoolStandings } = build(supabase, [
      pool('p1', ['a1', 'a2', 'a3']),
      pool('p2', ['b1', 'b2', 'b3']),
    ]);

    const { order, sourcePhaseId } = await service.rankFromCompletedPools('t1', null, STILL_IN);

    // The cross-Pool order of the bracket (`buildCrossPoolSnakeRanking`): every winner, then every
    // second with the Pools the other way round, then every third.
    expect(order).toEqual(['a1', 'b1', 'b2', 'a2', 'a3', 'b3']);
    expect(getPoolStandings).toHaveBeenCalledWith('t1', 'by-pool', 1);
    expect(queriedTables(supabase.from)).toEqual(['phases', 'matches']);
    // Reported even though the caller did not name it — the config schema
    // requires a sourcePhaseId, and this is the only place that knows it.
    expect(sourcePhaseId).toBe('pool-1');
  });

  it('leaves out a Fighter who went out in the Pools, and closes her place up', async () => {
    const { service } = build(mockSupabase(completedPool), [
      pool('p1', ['gone', 'a1', 'a2']),
      pool('p2', ['b1', 'b2']),
    ]);

    const { order } = await service.rankFromCompletedPools('t1', null, STILL_IN);

    // a1 stands for Pool 1 at place 1: a hole there would put both her and a2 one place late.
    expect(order).toEqual(['a1', 'b1', 'b2', 'a2']);
  });

  it('the draw gives it the Fighters still in, and no other', async () => {
    const { service } = build(mockSupabase(completedPool), [pool('p1', ['gone', 'a1', 'a2'])]);

    const seeding = await service.resolveSeeding(
      't1',
      ['a1', 'a2'].map((id) => ({ id, seed: null, bibNumber: null, hemaRatingsId: null })),
      { seedingStrategy: 'by-pool-rank' } as GenerateSwissDto,
    );

    expect(seeding).toEqual({
      order: ['a1', 'a2'],
      seed: null,
      coverage: null,
      sourcePhaseId: 'pool-1',
    });
  });
});
