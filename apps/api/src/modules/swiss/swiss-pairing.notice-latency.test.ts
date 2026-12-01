import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { asSupabase as as, readState } from './swiss.fixtures';
import { SwissPairingService } from './swiss-pairing.service';

/**
 * Hard rule 3 (T15 addition 1): a Swiss round is committed on the pad's path, by the completion of
 * the round's last bout. Its notice goes through the job queue, whose client retries for minutes
 * when Redis is down; awaited, it held the pad's save that long. The notice never throws, so it is
 * not waited for: the commit answers at once, and the notice goes on by itself.
 */
const notAnswered = (attempt: Promise<unknown>) =>
  Promise.race([
    attempt.then(() => 'answered'),
    new Promise((resolve) => setTimeout(() => resolve('still waiting'), 50)),
  ]);

describe('SwissPairingService — the round notice', () => {
  it('a notice that never answers does not hold the commit', async () => {
    const [tables, functions] = withStampedRules({
      ...readState(),
      lices: { rows: [{ id: 'lice-a', event_id: 'e1', sort_order: 1 }] },
    });
    const supabase = mockSupabase(tables, {
      ...functions,
      swiss_commit_round: () => ({
        data: { status: 'committed', roundId: 'sr1', matchIds: ['m1', 'm2'] },
        error: null,
      }),
    });
    const notifications = { swissRoundPublished: vi.fn(() => new Promise<void>(() => {})) };
    const service = new SwissPairingService(
      as(supabase),
      { scheduleGroupUnchecked: vi.fn(async () => ({})) } as never,
      undefined as never,
      notifications as never,
    );

    expect(await notAnswered(service.commitNextRound('p1'))).toBe('answered');
    expect(notifications.swissRoundPublished).toHaveBeenCalledWith('sr1');
  });
});
