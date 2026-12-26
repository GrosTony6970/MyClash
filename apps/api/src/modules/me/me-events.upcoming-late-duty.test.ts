/**
 * "Next up" on a late piste. Léa referees the bout planned from 14:00 to 14:05. At 14:10 it has not
 * started: it is still her next duty. Rows in me-events.drafts.fixtures.ts.
 */
import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { clubMember, meController, scheduleDouble, signedIn } from './me-events.drafts.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-04-10T12:10:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('/me/upcoming on a late piste', () => {
  it.each([
    ['scheduled', ['m-late']],
    ['completed', []],
  ])('a duty past its planned end, its bout %s', async (status, expected) => {
    const schedule = scheduleDouble();
    schedule.mockImplementation((async (eventId: string) => ({
      matches: [],
      refereeSlots:
        eventId === 'e-pub'
          ? [
              {
                id: 'd-1',
                matchId: 'm-late',
                poolId: null,
                scheduledAt: '2027-04-10T12:00:00Z',
                startsAt: '2027-04-10T12:00:00Z',
                endsAt: '2027-04-10T12:05:00Z',
              },
            ]
          : [],
    })) as never);
    const db = mockSupabase({
      ...clubMember(),
      matches: { rows: [{ id: 'm-late', pool_id: null, status }] },
    });
    const read = await meController(db, schedule).upcoming(signedIn as never, '20');
    expect(read.items.map((item) => item.matchId)).toEqual(expected);
    expect(read.partial).toBe(false);
  });
});
