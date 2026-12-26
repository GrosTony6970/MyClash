import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, queriedTables } from '../../common/testing/supabase-chain';
import type { RefereeSlot } from '../persons/public-schedule.service';
import { lateDuties } from './late-duties';

const NOW = new Date('2026-06-06T10:10:00Z');
const duty = (id: string, over: Partial<RefereeSlot>) =>
  ({ id, matchId: '', poolId: null, endsAt: '2026-06-06T10:05:00Z', ...over }) as RefereeSlot;
const bout = (id: string, status: string, pool_id: string | null = null) => ({
  id,
  status,
  pool_id,
});

beforeEach(quietFailedCalls);

describe('the duties a late piste still owes', () => {
  it('holds a duty past its planned end while a bout of it waits or is fought', async () => {
    const db = mockSupabase({
      matches: {
        rows: [
          bout('waits', 'scheduled'),
          bout('halted', 'paused'),
          bout('over', 'completed'),
          bout('void', 'voided'),
          bout('a1', 'completed', 'pool-a'),
          bout('a2', 'scheduled', 'pool-a'),
          bout('b1', 'completed', 'pool-b'),
        ],
      },
    });
    const late = await lateDuties(
      db.service as never,
      [
        duty('d-waits', { matchId: 'waits' }),
        duty('d-halted', { matchId: 'halted' }),
        duty('d-over', { matchId: 'over' }),
        duty('d-void', { matchId: 'void' }),
        duty('d-pool-a', { poolId: 'pool-a' }),
        duty('d-pool-b', { poolId: 'pool-b' }),
        // One bout of Pool A, not the whole Pool: its own bout decides.
        duty('d-a1', { matchId: 'a1', poolId: 'pool-a' }),
      ],
      NOW,
    );
    expect([...late]).toEqual(['d-waits', 'd-halted', 'd-pool-a']);
  });

  it('reads nothing when every duty is still inside its planned time', async () => {
    const db = mockSupabase({ matches: { rows: [] } });
    const ahead = duty('d', { matchId: 'waits', endsAt: '2026-06-06T10:30:00Z' });
    const open = duty('e', { matchId: 'waits', endsAt: null });
    expect((await lateDuties(db.service as never, [ahead, open], NOW)).size).toBe(0);
    expect(queriedTables(db.from)).toEqual([]);
  });

  it('fails when the bouts cannot be read', async () => {
    const db = mockSupabase({ matches: { data: null, error: { message: 'boom' } } });
    await expect(
      lateDuties(db.service as never, [duty('d', { matchId: 'waits' })], NOW),
    ).rejects.toThrow();
  });
});
