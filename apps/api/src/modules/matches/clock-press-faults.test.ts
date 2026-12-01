import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { supabaseChain } from '../../common/testing/supabase-chain';
import { BOUT, HALTED, NOW, press, setup, wroteNothing } from './clock-late-press.fixtures';

/**
 * Ruling 1148: a blip on a queued clock press is a fault (a 500), which the pad sends again by
 * itself. As a 400 (the database's English), the pad held the press in Review at once, and every
 * later row of its bout waited behind it. A refusal is `clock-late-press.write.test.ts`'s.
 */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

/** The columns of `getClockState`'s read of the timeline. */
const CLOCK_READ = 'id, type, reason, occurred_at, adjustment_ms';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  quietFailedCalls();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('a queued clock press that meets a blip', () => {
  it('on the insert of its row: a 500 at once, asked once', async () => {
    const { db, clock } = setup(HALTED);
    const real = db.service.from;
    let inserts = 0;
    db.service.from = vi.fn((table: string) => {
      const chain = real(table);
      chain.insert = vi.fn(() => {
        inserts += 1;
        return Promise.resolve({ error: FETCH_FAILED });
      }) as never;
      return chain;
    }) as never;

    await expect(clock.latePress(BOUT, 'resume', press('10:05:00'))).rejects.toEqual(
      new OwnWordsError('the write of match_events: no code'),
    );
    expect(inserts).toBe(1);
  });

  it('on the read of the clock: a 500, before any row', async () => {
    const { db, clock } = setup(HALTED);
    const real = db.service.from;
    db.service.from = vi.fn((table: string) => {
      const chain = real(table);
      if (table !== 'match_events') return chain;
      const { select } = chain;
      chain.select = vi.fn((columns: string) =>
        columns === CLOCK_READ
          ? supabaseChain({ data: null, error: FETCH_FAILED })
          : select(columns),
      ) as never;
      return chain;
    }) as never;

    await expect(clock.latePress(BOUT, 'resume', press('10:05:00'))).rejects.toEqual(
      new OwnWordsError('the read of match_events: no code'),
    );
    wroteNothing(db);
  });
});
