/**
 * The database calls of a pool round (`pool-round-writes.ts`), what they send and read (S2 part 3,
 * Task 4): a Pool's level travels in the prepare and the write, and comes back in the read the
 * plans are made from. The double ignores a select's columns and an rpc's arguments, so both are
 * asserted here.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { planRoundWrites } from './plan-round-writes';
import { preparePoolRound, roundPoolsOf, writePoolRound } from './pool-round-writes';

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
