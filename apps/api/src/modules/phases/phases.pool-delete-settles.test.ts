import { afterEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { writesTo, type ChainResult } from '../../common/testing/supabase-chain';
import { makeService, NO_ROWS, pool, T } from './phases.pool-faults.fixtures';

/**
 * S4 left this named: deleting a Pool asked nothing of the auto-finish. Story: a Pools-only
 * Tournament, Longsword, has two Pools. Pool 2 is fought to its last bout. Nobody of Pool 1 came,
 * so the organiser deletes Pool 1 before a bout starts. Pool 2's bouts are now the whole last
 * round, and none is left: the Tournament is over, and it ended only at the Event's end.
 *
 * Only this delete can end a Tournament. Deleting a round's every Pool, or a bracket, takes the
 * last part itself away, and a part that does not exist is never over (`FormatProgressService`).
 */

afterEach(() => vi.restoreAllMocks());

/** The Pool read by its context, the count of its phase's Pools (two), the delete, the Pools left. */
const POOL_1_OF_TWO: ChainResult[] = [
  { data: pool('pool-1'), error: null },
  { data: null, count: 2, error: null },
  NO_ROWS,
  { data: [{ id: 'pool-2' }], error: null },
];

describe('deletePool asks the Tournament auto-finish', () => {
  it('asks it once for the Tournament, after the Pool is gone', async () => {
    const completeIfOver = vi.fn().mockResolvedValue(true);
    const { service, supabase } = makeService({ pools: POOL_1_OF_TWO }, { completeIfOver });

    await service.deletePool('pool-1', 'user-1');

    expect(completeIfOver.mock.calls).toEqual([[T]]);
    expect(writesTo(supabase, 'pools').map((write) => write.op)).toEqual(['delete']);
  });

  it('a failed ask is logged, and the delete already done still succeeds', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const completeIfOver = vi.fn().mockRejectedValue(new Error('tournament read failed: boom'));
    const { service } = makeService({ pools: POOL_1_OF_TWO }, { completeIfOver });

    await expect(service.deletePool('pool-1', 'user-1')).resolves.toBeUndefined();

    // `logReason`: the error's kind, never a message from below (it can hold a value).
    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      `Tournament completion after a delete of bouts of ${T} failed: Error`,
    ]);
  });

  it('a refused delete asks nothing', async () => {
    const completeIfOver = vi.fn();
    const { service } = makeService(
      {
        pools: [POOL_1_OF_TWO[0]!, { data: null, count: 1, error: null }],
        phases: [
          {
            data: [
              { id: 'phase-1', round: 1, drawn_at: null },
              { id: 'phase-2', round: 2, drawn_at: null },
            ],
            error: null,
          },
        ],
      },
      { completeIfOver },
    );

    await expect(service.deletePool('pool-1', 'user-1')).rejects.toThrow();

    expect(completeIfOver).not.toHaveBeenCalled();
  });
});

describe('the other deletes of bouts ask it too', () => {
  it("deleting a round's every Pool asks it once, after the phase is gone", async () => {
    const completeIfOver = vi.fn().mockResolvedValue(false);
    const { service, supabase } = makeService({}, { completeIfOver });

    await service.deleteAllPools(T, 'user-1');

    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['delete']);
    expect(completeIfOver.mock.calls).toEqual([[T]]);
  });

  it('deleting a bracket asks it once for its Tournament', async () => {
    const completeIfOver = vi.fn().mockResolvedValue(false);
    const bracket = {
      id: 'phase-b',
      tournament_id: T,
      type: 'single_elim',
      tournaments: { event_id: 'event-1', events: { organization_id: 'org-1' } },
    };
    const { service, supabase } = makeService(
      { phases: { rows: [bracket] }, matches: { rows: [] }, audit_log: { rows: [] } },
      { completeIfOver },
    );

    await service.deleteBracketPhase('phase-b', 'user-1');

    expect(writesTo(supabase, 'phases').map((write) => write.op)).toEqual(['delete']);
    expect(completeIfOver.mock.calls).toEqual([[T]]);
  });
});
