/**
 * Alice's bout is planned at 11:00 on Piste 2. It is 10:50 and her planned alert is due: what she reads
 * depends on the piste (rulings 1701, 1702).
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { mockSupabase, queriedTables, type SupabaseRow } from '../common/testing/supabase-chain';
import { at, boutRow, fire, people, plannedAlert } from './alert-at-piste.fixtures';
import { newSideKey, NotificationSchedulerService } from './notification-scheduler.worker';

let log: MockInstance<Logger['log']>;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('10:50')), toFake: ['Date'] });
  log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const HERS = boutRow('m4', '11:00');
const LATE = [
  boutRow('m1', '10:30', { status: 'running' }),
  boutRow('m2', '10:40'),
  boutRow('m3', '10:50'),
  HERS,
];

describe("a Fighter's planned alert, when its minute comes", () => {
  it('on a piste that is on time: the words that were queued', async () => {
    const { answer, rang, updateData } = await fire([
      boutRow('m3', '10:45', { status: 'running' }),
      HERS,
    ]);

    await expect(answer).resolves.toBe('sent');
    expect(rang()).toEqual([expect.objectContaining({ body: 'As queued.' })]);
    expect(updateData).not.toHaveBeenCalled();
  });

  it('on a late piste: it says so, with how many bouts come before hers', async () => {
    const { answer, rang, updateData } = await fire(LATE);

    await expect(answer).resolves.toBe('sent');
    expect(rang()).toEqual([
      {
        title: 'Votre piste a du retard / Your piste is running late',
        body:
          'Piste 2 a du retard : 3 combats avant le vôtre. Nous vous préviendrons quand ce sera votre tour. / ' +
          'Piste 2 is running late: 3 bouts before yours. We will tell you when you are next.',
        url: '/notifications',
        severity: undefined,
      },
    ]);
    // The queue keeps the job a day: what it told is read again.
    expect(updateData.mock.calls).toEqual([[{ ...plannedAlert(), told: 'late' }]]);
  });

  it('on a late piste with no name: a stand-in in each language', async () => {
    const nameless = { lices: { name: null, events: { timezone: 'Europe/Paris' } } };
    const { answer, rang } = await fire([...LATE.slice(0, 3), boutRow('m4', '11:00', nameless)]);

    await answer;
    expect(rang()[0]?.body).toMatch(
      /^Votre piste a du retard : 3 .* \/ Your piste is running late: 3 /,
    );
  });

  it.each(['running', 'paused', 'completed', 'voided'])(
    'nothing when her bout is %s, and the log says why',
    async (status) => {
      const { answer, rang } = await fire([
        ...LATE.slice(0, 3),
        boutRow('m4', '11:00', { status }),
      ]);

      await expect(answer).resolves.toBe('dropped');
      expect(rang()).toEqual([]);
      expect(log).toHaveBeenCalledWith('Dropped match_starting for m4: in play, over or gone');
    },
  );

  it('nothing when her bout was deleted since the check that it is public', async () => {
    const rows = [{ data: HERS }, { data: HERS }, { data: null }];
    const { answer, rang } = await fire([HERS], plannedAlert(), { matches: rows });

    await expect(answer).resolves.toBe('dropped');
    expect(rang()).toEqual([]);
  });

  it.each<[string, SupabaseRow]>([
    ['on no piste', { lice_id: null, lices: null }],
    ['with no planned time', { scheduled_at: null }],
  ])('the words that were queued for a bout %s', async (_, row) => {
    const { answer, rang } = await fire([...LATE.slice(0, 3), boutRow('m4', '11:00', row)]);

    await expect(answer).resolves.toBe('sent');
    expect(rang()).toEqual([expect.objectContaining({ body: 'As queued.' })]);
  });

  it('a piste that cannot be read fails the job: it is not "on time", and nobody is rung', async () => {
    const rows = { data: HERS };
    const matches = [rows, rows, rows, { error: { message: 'timeout' } }];
    const { answer, rang } = await fire([HERS], plannedAlert(), { matches });

    await expect(answer).rejects.toThrow('queue of piste piste-2 read failed: timeout');
    expect(rang()).toEqual([]);
  });

  it('an alert about something else reads no piste', async () => {
    const spar = { ...plannedAlert(), kind: 'spar_agreed' as const, preference: undefined };
    const { answer, rang, db } = await fire(LATE, spar);

    await answer;
    expect(rang()).toHaveLength(1);
    expect(queriedTables(db.from)).not.toContain('matches');
  });
});

describe('the memory of what it told', () => {
  function scheduler(held: { remove: () => Promise<void>; finishedOn?: number } | null = null) {
    const queue = { add: vi.fn(), getJob: vi.fn().mockResolvedValue(held) };
    const db = mockSupabase({ matches: { rows: [HERS] }, ...people([HERS]) });
    return { queue, service: new NotificationSchedulerService(queue as never, db as never) };
  }

  it('stays in the queue for a day once it fired', async () => {
    const { queue, service } = scheduler();

    await service.scheduleMatchStartingMany(['m4'], new Date(at('09:00')));

    expect(queue.add.mock.calls.map((call) => call[2])).toEqual([
      expect.objectContaining({ removeOnComplete: { age: 86_400 }, delay: 110 * 60_000 }),
      expect.objectContaining({ removeOnComplete: { age: 86_400 }, delay: 110 * 60_000 }),
    ]);
  });

  it('goes when the bout is timed again: the new alert takes its place', async () => {
    const remove = vi.fn();
    const { queue, service } = scheduler({ remove, finishedOn: Date.parse(at('08:50')) });

    await service.scheduleMatchStartingMany(['m4'], new Date(at('09:00')));

    expect(remove).toHaveBeenCalledTimes(2);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  it('a name that arrives on the other side touches the alert of nobody who was told', async () => {
    const { queue, service } = scheduler();
    const newSides = new Set([newSideKey('m4', 'reg-m4-blue')]);

    await service.scheduleMatchStartingMany(['m4'], new Date(at('09:00')), { newSides });

    const told = queue.add.mock.calls.map((call) => (call[1] as { userId: string }).userId);
    expect(told).toEqual(['u-m4-blue']);
  });
});
