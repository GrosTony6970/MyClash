/**
 * The database calls of a pool round (`pool-round-writes.ts`), what they send and read (S2 part 3,
 * Task 4): a Pool's level travels in the prepare and the write, and comes back in the read the
 * plans are made from. The double ignores a select's columns and an rpc's arguments, so both are
 * asserted here.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST, LOST_AT_COMMIT, lostOf } from '../../../common/testing/failing-call';
import { lastFunctionParams } from '../../../common/testing/migration-function';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { planRoundWrites } from './plan-round-writes';
import { preparePoolRound, roundPoolsOf, writePoolRound } from './pool-round-writes';

// A lost answer of a draw is asked for again after a few seconds: no test sleeps.
vi.mock('../../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));
beforeEach(quietFailedCalls);

// A preparation tells nobody, and preparing again repairs it: only a draw is sent again (ruling 1089,
// `draw-round.answer-lost.test.ts`).
describe('the write of a preparation', () => {
  it.each([
    ['cut at the commit', LOST_AT_COMMIT, 'the call of write_pool_round: no code'],
    ['cut before the answer', LOST, lostOf('the call of write_pool_round')],
  ])('sent once, with no id and no actor, its answer %s', async (_what, lost, said) => {
    const db = mockSupabase({}, { write_pool_round: () => lost });
    const writes = planRoundWrites([], [{ size: 2, entrantIds: null, tier: null }], 5);
    const args = { phaseId: 'r2', seenDrawnAt: null, discard: 0, matchRulesId: 'c', writes };

    await expect(writePoolRound(db as never, { ...args, draw: null })).rejects.toThrow(said);

    expect(db.rpc.mock.calls).toEqual([
      [
        'write_pool_round',
        {
          p_phase: 'r2',
          p_seen_drawn_at: null,
          p_discard: 0,
          p_match_rules: 'c',
          p_writes: writes,
          p_draw: null,
          p_write: null,
          p_actor: null,
        },
      ],
    ]);
    expect(Object.keys(db.rpc.mock.calls[0]![1]!)).toEqual(lastFunctionParams('write_pool_round'));
  });
});

describe('a Pool level through the database calls', () => {
  it('prepare sends each Pool with its tier', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const db = mockSupabase(
      {},
      {
        prepare_pool_round: (args) => {
          sent.push(args);
          return { data: { phaseId: 'r2', poolIds: [] }, error: null };
        },
      },
    );
    const pools = [
      { name: 'Pool 5', sort_order: 4, labels: ['L1-P5-M1'], tier: 'upper' as const },
      { name: 'Pool 6', sort_order: 5, labels: ['L1-P6-M1'], tier: 'lower' as const },
    ];

    await preparePoolRound(db as never, { tournamentId: 't', round: 2, pools, matchRulesId: 'c' });

    expect(sent[0]?.['p_pools']).toEqual(pools);
  });

  it('the write sends each Pool with its tier', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const db = mockSupabase(
      {},
      {
        write_pool_round: (args) => {
          sent.push(args);
          return { data: 'done', error: null };
        },
      },
    );
    const writes = planRoundWrites([], [{ size: 2, entrantIds: null, tier: 'lower' }], 5);

    await writePoolRound(db as never, {
      phaseId: 'r2',
      seenDrawnAt: null,
      discard: 0,
      matchRulesId: 'c',
      writes,
      draw: null,
    });

    const pools = (sent[0]?.['p_writes'] as { pools: Array<{ tier: unknown }> }).pools;
    expect(pools.map((pool) => pool.tier)).toEqual(['lower']);
  });

  it('a write Postgres ends in a deadlock is planned again; any other fault is thrown', async () => {
    const answering = (code: string) => {
      const error = { code, message: 'x' } as never;
      const db = mockSupabase({}, { write_pool_round: () => ({ data: null, error }) });
      const writes = planRoundWrites([], [{ size: 2, entrantIds: null, tier: null }], 5);
      const args = { phaseId: 'r2', seenDrawnAt: null, discard: 0, matchRulesId: 'c' };
      return writePoolRound(db as never, { ...args, writes, draw: null });
    };
    expect(await answering('40P01')).toBe('stale');
    await expect(answering('57014')).rejects.toThrow('the call of write_pool_round');
  });

  it("the read of a round's Pools brings each Pool's tier back", async () => {
    const db = mockSupabase({
      pools: {
        rows: [
          {
            id: 'p5',
            phase_id: 'r2',
            name: 'Pool 5',
            sort_order: 4,
            tier: 'upper',
            matches: [
              { id: 'b1', match_number_label: 'M1', scheduled_at: '2026-12-19T13:00:00Z' },
              { id: 'b2', match_number_label: 'M2', lice_id: 'piste-1' },
              { id: 'b3', match_number_label: 'M3', scheduled_at: null, lice_id: null },
            ],
          },
          { id: 'p6', phase_id: 'r2', name: 'Pool 6', sort_order: 5, tier: null, matches: [] },
        ],
      },
    });

    const pools = await roundPoolsOf(db as never, 'r2');

    expect(selectsFor(db.from, 'pools')).toEqual([
      'id, name, sort_order, tier, matches(id, match_number_label, scheduled_at, lice_id)',
    ]);
    expect(filtersFor(db.from, 'pools', 'eq')).toEqual([['phase_id', 'r2']]);
    expect(pools.map((pool) => [pool.poolId, pool.tier])).toEqual([
      ['p5', 'upper'],
      ['p6', null],
    ]);
    // A time or a piste: what the words of a check say is lost.
    expect(pools[0]!.bouts).toEqual([
      { boutId: 'b1', label: 'M1', placed: true },
      { boutId: 'b2', label: 'M2', placed: true },
      { boutId: 'b3', label: 'M3', placed: false },
    ]);
  });
});
