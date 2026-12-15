/**
 * Pool numbers move only while nothing later is drawn (`round-locks.ts`; spec call 9).
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../../common/observability/sentry';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import type { PoolPhase } from '../pool-phases';
import {
  assertNoLaterRound,
  assertNoLaterRoundDrawn,
  assertRoundBeforeExists,
  thenRenumber,
} from './round-locks';

vi.mock('../../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const phase = (round: 1 | 2 | 3, drawnAt: string | null = null): PoolPhase => ({
  id: `r${round}`,
  round,
  drawnAt,
  config: {},
});
const DRAWN = '2026-12-19T13:00:00Z';
const codeOf = (run: () => void) => {
  try {
    run();
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(ConflictException);
    return ((error as ConflictException).getResponse() as { code: string }).code;
  }
};

describe('the locks of a round', () => {
  it('round 1 changes while round 2 is prepared, never once it is drawn', () => {
    expect(codeOf(() => assertNoLaterRoundDrawn([phase(1), phase(2)], 1))).toBeNull();
    expect(codeOf(() => assertNoLaterRoundDrawn([phase(1), phase(2, DRAWN)], 1))).toBe(
      'later_round_drawn',
    );
    // A drawn round of its own, or an earlier one, does not lock it.
    expect(codeOf(() => assertNoLaterRoundDrawn([phase(1), phase(2, DRAWN)], 2))).toBeNull();
  });

  it('a Pool of round 3 needs a round 2: round_before_missing, as prepare and draw say', () => {
    expect(codeOf(() => assertRoundBeforeExists([phase(1)], 3))).toBe('round_before_missing');
    expect(codeOf(() => assertRoundBeforeExists([phase(1), phase(2)], 3))).toBeNull();
    expect(codeOf(() => assertRoundBeforeExists([], 1))).toBeNull();
  });

  it("round 1's Pools are deleted only while no later round exists", () => {
    expect(codeOf(() => assertNoLaterRound([phase(1), phase(2)], 1))).toBe('later_round_exists');
    expect(codeOf(() => assertNoLaterRound([phase(1), phase(2)], 2))).toBeNull();
  });
});

describe('thenRenumber', () => {
  const deps = (rpc: ReturnType<typeof vi.fn>) => ({
    db: { rpc } as never,
    logger: { error: vi.fn() },
  });

  it('calls nothing when no round is prepared', async () => {
    const rpc = vi.fn();
    await thenRenumber(deps(rpc), 't-1', [phase(1), phase(2, DRAWN)], async () => 'written');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('renumbers after the write, and after a write that failed half-way', async () => {
    const rpc = vi.fn(async () => ({ data: 0, error: null }));
    await thenRenumber(deps(rpc), 't-1', [phase(1), phase(2)], async () => 'written');
    await expect(
      thenRenumber(deps(rpc), 't-1', [phase(1), phase(2)], async () => {
        throw new Error('the write of pools: timeout');
      }),
    ).rejects.toThrow('timeout');
    expect(rpc.mock.calls).toEqual([
      ['renumber_prepared_rounds', { p_tournament: 't-1' }],
      ['renumber_prepared_rounds', { p_tournament: 't-1' }],
    ]);
  });

  it("a renumber that fails is reported, never the write's answer", async () => {
    quietFailedCalls();
    const rpc = vi.fn(async () => ({ data: null, error: { message: 'no', code: '57014' } }));
    const d = deps(rpc);
    await expect(thenRenumber(d, 't-1', [phase(1), phase(2)], async () => 'written')).resolves.toBe(
      'written',
    );
    expect(d.logger.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(captureApiException)).toHaveBeenCalledWith(expect.anything(), {
      door: 'phases/pool-rounds-renumber',
    });
  });
});
