/**
 * The daily clean-up closes the people drafts nobody answered for a day (ruling 1060): Marie gave
 * Claude 24 addresses, closed her laptop and never said yes. It runs with the retention switch off, and
 * before the settings are read: they cannot stop it. What it writes is in draft-addresses.test.ts.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { RetentionService } from './retention.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const DRAFTS = 'organizer_ai_assistant_drafts';
const SETTINGS = 'data_retention_settings';
/** Every other table the sweep may delete from. */
const SWEPT = [
  'guest_sessions',
  'ai_usage_log',
  'platform_ai_usage_log',
  'fighter_ai_usage_log',
  'event_broadcast_recipients',
  'spar_flags',
  'global_person_claim_tokens',
  'schedule_changes',
];

function world(enabled: boolean) {
  const nothing = { data: [], error: null };
  const db = mockSupabase({
    ...Object.fromEntries(SWEPT.map((table) => [table, nothing])),
    [SETTINGS]: { data: { enabled }, error: null },
    [DRAFTS]: { data: [{ id: 'd-1' }, { id: 'd-2' }], error: null },
  });
  return { db, sweep: () => new RetentionService(db as never).runSweep() };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

describe('the people drafts nobody answered', () => {
  it('are closed with the retention switch off, and nothing else is touched', async () => {
    const { db, sweep } = world(false);
    expect(await sweep()).toEqual({ [`${DRAFTS}.closed`]: 2 });
    expect(db.writes.map(({ table, op }) => [table, op])).toEqual([[DRAFTS, 'update']]);
  });

  it('are closed first with it on, and the last run says how many', async () => {
    const { db, sweep } = world(true);
    const removed = await sweep();
    expect(removed).toMatchObject({ [`${DRAFTS}.closed`]: 2, global_person_claim_tokens: 0 });
    expect(db.writes[0]).toMatchObject({ table: DRAFTS, op: 'update' });
    expect(writesTo(db, SETTINGS)[0]?.row).toMatchObject({ last_run_removed: removed });
  });

  it('are closed even when the settings cannot be read', async () => {
    const { db, sweep } = world(true);
    failCall(db.from, { table: SETTINGS, verb: 'select' });
    await expect(sweep()).rejects.toThrow('retention settings');
    expect(db.writes.map(({ table }) => table)).toEqual([DRAFTS]);
  });

  it('a close that fails is reported, and the rest of the sweep runs', async () => {
    quietFailedCalls();
    const { db, sweep } = world(true);
    failCall(db.from, { table: DRAFTS, verb: 'update' });

    expect(await sweep()).toMatchObject({ [`${DRAFTS}.closed`]: 0 });
    expect(writesTo(db, 'guest_sessions')).toHaveLength(1);
    expect(captureApiException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: lostOf(`the write of ${DRAFTS}`) }),
      { door: 'data-retention' },
    );
  });
});
