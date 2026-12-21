/**
 * The message that a referee's bouts moved (ruling 1073): who gets none, what a trouble of the queue does, and
 * how the message names the duty and the time. The stories of the moves are `duty-move-notice.test.ts`'s.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../common/testing/failing-call';
import { quietFailedCalls } from '../common/testing/quiet-failed-calls';
import type { SupabaseRow } from '../common/testing/supabase-chain';
import {
  at,
  boutRow,
  dutyRow,
  from,
  poolOf,
  PUBLIC,
  refereeDay,
} from './duty-move-notice.fixtures';
import { MOVED_DUTY_COLUMNS } from './duty-move-notice';

let warn: ReturnType<typeof vi.spyOn>;
// Some tests drive a failed read on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at('08:00')));
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const POOL_5_AT = (time: string) => from('c1', 2, time);
const messages = (day: ReturnType<typeof refereeDay>) =>
  day.read
    .filter(([, , words]) => words.startsWith('Your duty'))
    .map(([time, , words]) => [time, words]);
const MOVED = 'Your duty in Longsword Open · Pool 5 (Table) now starts at 16:00.';

async function lockedAt(time = '09:00', ...args: Parameters<typeof refereeDay>) {
  const day = refereeDay(...args);
  await day.lock(time);
  return day;
}
const zoes = (day: ReturnType<typeof refereeDay>): SupabaseRow =>
  day.duties.find((row) => row['id'] === 'zoe-5')!;
/** Zoé's duty in a Tournament of this status, of this Event. */
const inTournament = (status: string, event = PUBLIC.events) => [
  dutyRow('zoe-5', 'gp-zoe', {
    pool_id: 'pool-5',
    pools: poolOf('Pool 5', { ...PUBLIC, status, events: event }),
  }),
];

describe('nobody is told', () => {
  it.each<[string, SupabaseRow[], number]>([
    ['of a published Tournament: told', inTournament('published'), 1],
    ['of a draft Tournament', inTournament('draft'), 0],
    ['of a draft Event', inTournament('published', { ...PUBLIC.events, status: 'draft' }), 0],
    ['of a TEST Event', inTournament('running', { ...PUBLIC.events, event_kind: 'test' }), 0],
  ])('%s', async (_, duties, count) => {
    const day = await lockedAt('09:00', duties);
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.until('12:00');
    expect(messages(day)).toHaveLength(count);
  });

  it.each<[string, (day: ReturnType<typeof refereeDay>) => void]>([
    ['the plan is unlocked when it fires', (day) => (zoes(day)['status'] = 'assigned')],
    [
      'the profile went to another account',
      (day) => (day.people[1]!['claimed_by_user_id'] = 'u-ana'),
    ],
    ['the duty went to somebody else', (day) => void day.duties.splice(1, 1)],
  ])('when %s', async (_, change) => {
    const day = await lockedAt();
    await day.move('11:00', POOL_5_AT('16:00'));
    change(day);
    await day.until('12:00');
    expect(messages(day)).toEqual([]);
  });

  it('of a move on an unlocked plan while it is unlocked', async () => {
    const day = await lockedAt();
    zoes(day)['status'] = 'assigned';
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.until('13:00');
    expect(messages(day)).toEqual([]);
  });

  it('when no alert is held: nobody knows where the bouts were', async () => {
    const day = refereeDay();
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.until('12:00');
    expect(messages(day)).toEqual([]);
    // The reminder it set is where the next move starts from.
    await day.move('12:00', POOL_5_AT('17:00'));
    await day.until('13:00');
    expect(messages(day)).toHaveLength(1);
  });
});

/** Controller ruling K3: the lock tells a move made while the plan was unlocked. */
describe('the next lock', () => {
  it('tells it, from where the last lock left the bouts, then the reminder follows', async () => {
    const day = await lockedAt();
    zoes(day)['status'] = 'assigned';
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.lock('11:30');
    await day.until('15:55');
    expect(messages(day)).toEqual([['11:40', MOVED]]);
    expect(day.read.at(-1)).toEqual(['15:50', 'Zoé', 'Table starts soon.']);
  });

  it('tells by its lock message alone a duty whose rows changed: the moved one waiting is withdrawn', async () => {
    const day = await lockedAt();
    await day.move('11:00', POOL_5_AT('16:00'));
    // Unlocked within the ten minutes; then locked again, Zoé's rows changed.
    zoes(day)['status'] = 'assigned';
    await day.lock('11:05', ['zoe-5']);
    await day.until('13:00');
    expect(messages(day)).toEqual([]);
    expect([...day.queue.jobs.values()].some((job) => job.data.dutyMove)).toBe(false);
  });

  it('tells nothing of a move undone while unlocked, nor of a move under 15 minutes', async () => {
    const day = await lockedAt();
    zoes(day)['status'] = 'assigned';
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.move('11:10', POOL_5_AT('14:10'));
    await day.lock('11:30');
    await day.until('13:00');
    expect(messages(day)).toEqual([]);
  });
});

it('a plan locked again is where the next move starts from: what the lock told', async () => {
  const day = await lockedAt();
  await day.move('10:00', POOL_5_AT('16:00'));
  await day.until('10:20');
  // Unlocked: the Pool goes back to 14:00, and the lock tells it. Then ten minutes late: nothing.
  zoes(day)['status'] = 'assigned';
  await day.move('10:30', POOL_5_AT('14:00'));
  await day.lock('10:45');
  await day.move('11:30', POOL_5_AT('14:10'));
  await day.until('12:00');
  expect(messages(day)).toEqual([
    ['10:10', MOVED],
    ['10:55', 'Your duty in Longsword Open · Pool 5 (Table) now starts at 14:00.'],
  ]);
});

describe('a duty whose rows change in the ten minutes', () => {
  const row = (id: string, bout: string) =>
    dutyRow(id, 'gp-zoe', {
      match_id: bout,
      matches: boutRow(bout, null, {
        pool_id: 'pool-5',
        pools: { ...poolOf('Pool 5'), sort_order: 4 },
      }),
    });
  const early = () => boutRow('c0', '13:00', { pool_id: 'pool-5' });

  it('is told of the bouts that moved only: the lock tells of a bout given since', async () => {
    const day = await lockedAt('09:00', [row('r-1', 'c1'), row('r-2', 'c2')], [early()]);
    // Bout 2 alone moves: nothing to tell. Meanwhile she is given the bout at 13:00.
    await day.move('11:00', { c2: '15:00' });
    day.duties.push(row('r-3', 'c0'));
    await day.until('12:00');
    expect(messages(day)).toEqual([]);
  });

  it('and is told where it starts now, with the bout given since', async () => {
    const day = await lockedAt('09:00', [row('r-1', 'c1'), row('r-2', 'c2')], [early()]);
    await day.move('11:00', POOL_5_AT('16:00'));
    day.duties.push(row('r-3', 'c0'));
    await day.until('12:00');
    expect(messages(day)).toEqual([['11:10', MOVED.replace('16:00', '13:00')]]);
  });
});

describe('a trouble on the way', () => {
  it('a phone that could not be reached: the next move is told from the first "before"', async () => {
    const day = await lockedAt();
    await day.move('11:00', POOL_5_AT('16:00'));
    day.phone.send.mockRejectedValueOnce(Object.assign(new Error('down'), { statusCode: 500 }));
    await day.until('11:20');
    expect(messages(day)).toEqual([]);
    await day.move('11:30', POOL_5_AT('16:05'));
    await day.until('12:00');
    expect(messages(day)).toEqual([['11:40', MOVED.replace('16:00', '16:05')]]);
  });

  it('a move whose own refresh failed is told once: the message holds what it said', async () => {
    const day = await lockedAt();
    await day.move('11:00', POOL_5_AT('16:00'));
    day.queue.getJob.mockImplementationOnce(async () => {
      throw new Error('queue down');
    });
    await day.move('11:05', POOL_5_AT('16:30'));
    // A write at 11:30 that moves nothing: a piste.
    await day.move('11:30', POOL_5_AT('16:30'));
    await day.until('12:00');
    expect(messages(day)).toEqual([['11:10', MOVED.replace('16:00', '16:30')]]);
  });

  it('a queue that refuses one message waits for the others before the alerts are set again', async () => {
    const day = await lockedAt();
    const slow = day.queue.getJob.getMockImplementation()!;
    let first = true;
    day.queue.getJob.mockImplementation(async (id) => {
      if (id === 'notification.referee_duty_moved.pool-5_table_gp-zoe.u-zoe')
        throw new Error('down');
      // Paul's alert is read late, for his message: the alerts must not be set again before it.
      if (first && id.startsWith('notification.referee_starting.pool-3')) {
        first = false;
        await new Promise((go) => setTimeout(go, 20));
      }
      return slow(id);
    });
    await day.move('10:00', { ...from('b1', 10, '15:00'), ...POOL_5_AT('16:00') });
    day.queue.getJob.mockImplementation(slow);
    await day.until('12:00');
    expect(messages(day)).toEqual([
      ['10:10', 'Your duty in Longsword Open · Pool 3 (Table) now starts at 15:00.'],
    ]);
  });

  it('a queue that refuses one message fails no write, and the others are still queued', async () => {
    const day = await lockedAt();
    day.queue.getJob.mockImplementationOnce(async () => {
      throw new Error('queue down');
    });
    await expect(
      day.move('10:00', { ...from('b1', 10, '15:00'), ...POOL_5_AT('16:00') }),
    ).resolves.toBeUndefined();
    expect(warn.mock.calls).toEqual([
      [
        'The duty alerts of the changed bouts were not all set (the messages that they moved): queue down',
      ],
    ]);
    await day.until('12:00');
    expect(messages(day)).toEqual([['10:10', MOVED]]);
  });

  it.each<[table: string, read: string, columns?: string]>([
    ['matches', 'the bouts'],
    ['referee_assignments', 'the duty', MOVED_DUTY_COLUMNS],
    ['global_persons', 'who holds the profile', 'id'],
  ])(
    'a read of %s that fails when it fires sends nothing, and the job failed: %s',
    async (lost, _, columns) => {
      const day = await lockedAt();
      await day.move('11:00', POOL_5_AT('16:00'));
      const asked = failCall(day.db.from, { table: lost, verb: 'select', columns });
      await day.until('12:00');
      expect(asked()).toBe(true);
      expect(messages(day)).toEqual([]);
      const [job] = [...day.queue.jobs.values()].filter((one) => one.data.dutyMove);
      expect(job).toMatchObject({ finishedOn: expect.any(Number), returnvalue: undefined });
    },
  );
});

it('a day moved at once reads in sets: 400 duties, 200 ids to a read, one message each', async () => {
  const many = Array.from({ length: 400 }, (_, n) => `m-${n}`);
  const day = await refereeDay(
    many.map((id, n) => dutyRow(`duty-${id}`, n % 2 ? 'gp-paul' : 'gp-zoe', { match_id: id })),
    many.map((id) => boutRow(id, '14:00')),
  );
  await day.until('09:00');
  await day.seam.refresh(many);
  day.db.from.mockClear();
  for (const id of many) day.bout(id)['scheduled_at'] = at('16:00');
  await day.seam.refresh(many);
  expect([...day.queue.jobs.values()].filter((job) => job.data.dutyMove)).toHaveLength(400);
  const lists = day.db.from.mock.results.flatMap(({ value }) =>
    (value as { in: ReturnType<typeof vi.fn> }).in.mock.calls.map(([, ids]) => (ids as []).length),
  );
  expect(Math.max(...lists)).toBe(200);
  expect(day.db.from.mock.calls.length).toBeLessThan(60);
});

describe('the words', () => {
  /** Zoé's one duty on this bout, moved at 11:00 in Paris; the English body. */
  async function said(bout: SupabaseRow, to: string, timezone = 'Europe/Paris', moveAt = '11:00') {
    const id = String(bout['id']);
    const day = await lockedAt(
      '09:00',
      [
        dutyRow('z', 'gp-zoe', {
          match_id: id,
          matches: bout,
          events: { status: 'published', timezone },
        }),
      ],
      [bout],
    );
    await day.move(moveAt, { [id]: to });
    await day.until(new Date(Date.now() + 11 * 60_000).toISOString());
    return messages(day).map(([, words]) => words);
  }
  const semi = (time: string) =>
    boutRow('1', time, {
      bracket_slots: { round: 2 },
      phases: { config_json: { bracketSize: 8 }, tournaments: PUBLIC },
    });

  it('names a bracket bout and a Swiss round by their code, as the board does', async () => {
    expect(await said(semi('14:00'), '16:00')).toEqual([
      'Your duty in Longsword Open · LSW-B-SF-M1 (Table) now starts at 16:00.',
    ]);
    const swiss = boutRow('4', '14:00', {
      swiss_round_id: 'r-3',
      swiss_rounds: { round_number: 3 },
    });
    expect(await said(swiss, '16:00')).toEqual([
      'Your duty in Longsword Open · LSW-S3 (Table) now starts at 16:00.',
    ]);
  });

  it('says the day when it is another one, than today or than where it was', async () => {
    expect(await said(semi('14:00'), '2026-05-03T09:30:00+02:00')).toEqual([
      'Your duty in Longsword Open · LSW-B-SF-M1 (Table) now starts on Sun 3 May, 09:30.',
    ]);
    expect(await said(semi('2026-05-03T09:30:00+02:00'), '16:00')).toEqual([
      'Your duty in Longsword Open · LSW-B-SF-M1 (Table) now starts on Sat 2 May, 16:00.',
    ]);
  });

  // 11:00 in Paris is 05:00 in New York.
  it.each<[string, string, string, string]>([
    [
      '20:00 there, past midnight in Paris',
      '2026-05-02T18:00:00-04:00',
      '2026-05-02T20:00:00-04:00',
      'at 20:00',
    ],
    [
      'past midnight there',
      '2026-05-02T23:30:00-04:00',
      '2026-05-03T00:15:00-04:00',
      'on Sun 3 May, 00:15',
    ],
  ])('reads the clock and the day of New York: %s', async (_, was, to, words) => {
    expect(await said(semi(was), to, 'America/New_York')).toEqual([
      `Your duty in Longsword Open · LSW-B-SF-M1 (Table) now starts ${words}.`,
    ]);
  });

  it.each<[string, string, string[]]>([
    ['2026-11-01T01:00:00-05:00', 'ten minutes later: nobody is told', []],
    [
      '2026-11-01T01:50:00-05:00',
      'an hour later, at the same hour on the clock: the zone says which one (K7)',
      ['Your duty in Longsword Open · LSW-B-SF-M1 (Table) now starts at 01:50 GMT-5.'],
    ],
  ])('counts real minutes over a change of the clocks: 01:50 to %s, %s', async (to, _, words) => {
    // New York, 1 November 2026: 01:59 of summer time is followed by 01:00 of winter time.
    const night = semi('2026-11-01T01:50:00-04:00');
    expect(await said(night, to, 'America/New_York', '2026-11-01T04:00:00Z')).toEqual(words);
  });
});
