/**
 * Alice (`m4-red`) fights the bout planned at 11:00 on Piste 2. What her phone says over the day, as the
 * piste runs on time, late or early (rulings 1701 to 1708).
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseRow } from '../common/testing/supabase-chain';
import { at, boutRow } from './alert-at-piste.fixtures';
import { EARLY, MORNING, pisteDay } from './next-on-piste.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('07:00')), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SOON = 'LSW-P4-M04 starts soon.';
const NEXT = 'You are next on Piste 2: LSW-P4-M04.';
const LATE = (count: number) =>
  `Piste 2 is running late: ${count} bouts before yours. We will tell you when you are next.`;
describe('one ring on a piste that is on time, two on a late one', () => {
  it('on time: the planned ring, and nothing when the bout before starts or ends', async () => {
    const day = pisteDay(MORNING());
    await day.plan();
    await day.start('10:41', 'm2');
    await day.end('10:49', 'm2');
    await day.start('10:52', 'm3');
    await day.end('11:02', 'm3');
    await day.start('11:03', 'm4');
    await day.until('12:00');

    expect(day.readBy('m4-red')).toEqual([['10:50:00', SOON]]);
  });

  it('late: her planned ring says so, and she is told when the bout before hers starts', async () => {
    const day = pisteDay(MORNING());
    await day.plan();
    await day.start('10:48', 'm1');
    await day.end('10:58', 'm1');
    await day.start('11:05', 'm2');
    await day.end('11:15', 'm2');
    await day.start('11:20', 'm3');
    await day.end('11:28', 'm3');
    await day.until('12:00');

    expect(day.readBy('m4-red')).toEqual([
      ['10:50:00', LATE(3)],
      ['11:20:15', NEXT],
    ]);
  });

  it('early: she is told when the bout before hers starts, and her planned ring stays silent', async () => {
    const day = pisteDay(MORNING());
    await day.plan();
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.until('10:55');

    expect(day.readBy('m4-red')).toEqual([['10:24:15', NEXT]]);
  });

  it('told that it starts soon, and the plan holds: the step queues nothing', async () => {
    const day = pisteDay(EARLY());
    await day.plan();
    await day.start('10:52', 'm3');

    expect([...day.queue.jobs.keys()].filter((id) => id.includes('match_next.m4'))).toEqual([]);
  });

  it('both due in the same seconds: the bout before starts at 10:49:50, and one phone rings once', async () => {
    const day = pisteDay(EARLY());
    await day.plan();
    await day.start('10:49:50', 'm3');
    await day.until('10:55');

    expect(day.readBy('m4-red')).toEqual([['10:50:00', SOON]]);
    expect(Logger.prototype.log).toHaveBeenCalledWith('Dropped match_next for m4: no longer next');
  });

  it('both Fighters of the bout are told, and nobody of a later one', async () => {
    const day = pisteDay(EARLY());
    await day.start('10:24', 'm3');
    await day.until('10:25');

    expect(day.read.map(([, who]) => who)).toEqual(['m4-red', 'm4-blue']);
  });
});

describe('who is told', () => {
  it('queues a phone alert and nothing else: no email, no switch of its own', async () => {
    const day = pisteDay(EARLY());
    await day.start('10:24', 'm3');

    expect(day.queue.add.mock.calls).toEqual(
      ['u-m4-red', 'u-m4-blue'].map((userId) => [
        'send',
        { kind: 'match_next', entityId: 'm4', userId, title: '', body: '', url: '/notifications' },
        {
          jobId: `notification.match_next.m4.${userId}`,
          delay: 15_000,
          removeOnComplete: { age: 86_400 },
          removeOnFail: 100,
        },
      ]),
    );
  });

  it('a Fighter in the bout before hers is there: she is told once that bout is over', async () => {
    const twice = EARLY().map((row) =>
      row['id'] === 'm3' ? { ...row, blue_registration_id: 'reg-m4-red' } : row,
    );
    const day = pisteDay(twice);
    await day.start('10:24', 'm3');
    await day.until('10:30');
    expect(day.readBy('m4-red')).toEqual([]);
    expect(day.readBy('m4-blue')).toEqual([['10:24:15', NEXT]]);

    await day.end('10:34', 'm3');
    await day.until('10:40');
    expect(day.readBy('m4-red')).toEqual([['10:34:15', NEXT]]);
  });

  it('a Fighter with no account: nothing is queued', async () => {
    const day = pisteDay(EARLY(), { persons: { rows: [] } });
    await day.start('10:24', 'm3');

    expect(day.queue.add).not.toHaveBeenCalled();
  });

  it('nobody before the day of the piste has begun: a Fighter marked absent at 08:00 forfeits', async () => {
    const day = pisteDay(MORNING());
    await day.plan();
    await day.end('08:10', 'm1');
    await day.end('10:15', 'm2');
    await day.until('10:30');

    expect(day.read).toEqual([]);
  });

  it('a bout that ends with no Start tells the next one: a forfeit, or a result typed by hand', async () => {
    const day = pisteDay(MORNING());
    await day.start('10:31', 'm1');
    await day.end('10:38', 'm1');
    await day.end('10:39', 'm2');
    await day.end('10:39:30', 'm3');
    await day.until('10:40');

    expect(day.readBy('m4-red')).toEqual([['10:39:45', NEXT]]);
  });
});

describe('a break (rulings 1705, 1706)', () => {
  const lunch = (...morning: SupabaseRow[]) => [
    ...morning,
    boutRow('m4', '14:00'),
    boutRow('m5', '14:10'),
  ];

  it('the last bout before lunch starts: her planned ring tells her, at 13:50', async () => {
    const day = pisteDay(lunch(boutRow('m1', '11:46'), boutRow('m2', '11:56')));
    await day.plan();
    await day.start('11:46', 'm1');
    await day.start('11:57', 'm2');
    await day.end('12:06', 'm2');
    await day.until('14:00');

    expect(day.readBy('m4-red')).toEqual([['13:50:00', SOON]]);
  });

  it('the morning overran, and she was promised it: she is told', async () => {
    const day = pisteDay(lunch(boutRow('m1', '11:46'), boutRow('m2', '11:56')));
    await day.plan();
    await day.start('13:49', 'm1');
    await day.start('14:01', 'm2');
    await day.until('14:30');

    expect(day.readBy('m4-red')).toEqual([
      ['13:50:00', LATE(2)],
      ['14:01:15', NEXT],
    ]);
  });

  it('a forfeit at 12:30 of the first bout after lunch does not call the next one', async () => {
    const day = pisteDay([boutRow('m2', '11:56'), boutRow('m3', '14:00'), boutRow('m4', '14:08')]);
    await day.plan();
    await day.start('11:57', 'm2');
    await day.end('12:06', 'm2');
    await day.end('12:30', 'm3');
    await day.until('14:00');

    expect(day.readBy('m4-red')).toEqual([['13:58:00', SOON]]);
  });
});

describe('the plan changes after she was told (ruling 1707)', () => {
  it('a small shift of a piste that runs early: no second ring', async () => {
    const day = pisteDay(EARLY());
    await day.plan();
    await day.start('10:24', 'm3');
    await day.move('10:26', {
      m4: { scheduled_at: at('11:10') },
      m5: { scheduled_at: at('11:20') },
    });
    await day.until('11:15');

    expect(day.readBy('m4-red')).toEqual([['10:24:15', NEXT]]);
  });

  it('her bout goes to the afternoon: she starts again', async () => {
    const day = pisteDay(EARLY());
    await day.plan();
    await day.start('10:05', 'm3');
    await day.move('10:10', { m4: { scheduled_at: at('15:00') } });
    await day.end('10:12', 'm3');
    await day.start('11:10', 'm5');
    await day.end('11:18', 'm5');
    await day.until('15:00');

    expect(day.readBy('m4-red')).toEqual([
      ['10:05:15', NEXT],
      ['14:50:00', SOON],
    ]);
  });

  it('her bout goes to Piste 4, where a bout is being fought: she is told of that piste', async () => {
    const other = {
      id: 'piste-4',
      lices: { name: 'Piste 4', events: { timezone: 'Europe/Paris' } },
    };
    const there = { lice_id: other.id, lices: other.lices };
    const day = pisteDay([...EARLY(), boutRow('m6', '10:40', there)]);
    await day.start('10:21', 'm6');
    await day.start('10:24', 'm3');
    await day.move('10:26', { m4: there });
    await day.until('10:30');

    expect(day.readBy('m4-red')).toEqual([
      ['10:24:15', NEXT],
      ['10:26:15', 'You are next on Piste 4: LSW-P4-M04.'],
    ]);
  });

  it('late for 11:00, then moved to the afternoon: that promise was for 11:00', async () => {
    const day = pisteDay(MORNING());
    await day.plan();
    await day.start('10:48', 'm1');
    const afternoon = { m2: '15:00', m3: '15:10', m4: '15:50', m5: '16:00' };
    await day.move(
      '10:55',
      Object.fromEntries(
        Object.entries(afternoon).map(([id, time]) => [id, { scheduled_at: at(time) }]),
      ),
    );
    await day.until('11:30');

    expect(day.readBy('m4-red')).toEqual([['10:50:00', LATE(3)]]);
  });
});

describe('her planned ring was lost (the review of this slice)', () => {
  it('her bout was forfeited at its minute, and is put back: she is told, first in line', async () => {
    const day = pisteDay([...EARLY().slice(0, 2), boutRow('m4', '11:00'), boutRow('m5', '11:10')]);
    await day.plan();
    await day.end('10:45', 'm4');
    await day.write('10:52', 'm4', { status: 'scheduled' });
    await day.until('11:05');

    expect(day.readBy('m4-red')).toEqual([['10:52:15', NEXT]]);
  });

  it('started by mistake as her alert was due, then reset, after a break', async () => {
    const day = pisteDay([boutRow('m2', '11:56'), boutRow('m4', '14:00'), boutRow('m5', '14:10')]);
    await day.plan();
    await day.start('11:57', 'm2');
    await day.end('12:05', 'm2');
    await day.start('13:49', 'm4');
    await day.write('13:51', 'm4', { status: 'scheduled', started_at: null });
    await day.until('14:00');

    expect(day.readBy('m4-red')).toEqual([['13:51:15', NEXT]]);
  });
});

describe('the message is looked at again as it is sent', () => {
  it('a pad back from 30 minutes with no network: nobody is called to a bout already fought', async () => {
    const day = pisteDay(MORNING());
    await day.start('10:31', 'm1');
    // Every press comes at 11:10, a second apart.
    for (const [second, id] of ['m2', 'm3', 'm4'].entries()) {
      await day.start(`11:10:0${second * 2}`, id);
      await day.end(`11:10:0${second * 2 + 1}`, id);
    }
    await day.until('11:20');

    expect(day.read.filter(([time]) => time > '11:00')).toEqual([
      ['11:10:19', 'm5-red', 'You are next on Piste 2: LSW-P4-M05.'],
      ['11:10:19', 'm5-blue', 'You are next on Piste 2: LSW-P4-M05.'],
    ]);
  });

  it('a bout put before hers in the meantime: not sent, then sent when it is true again', async () => {
    const day = pisteDay(EARLY());
    await day.start('10:24', 'm3');
    const extra = boutRow('m2', '10:55');
    await day.write('10:24:05', 'm2', {
      status: 'scheduled',
      started_at: null,
      scheduled_at: extra['scheduled_at'],
    });
    await day.until('10:30');
    expect(day.readBy('m4-red')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith('Dropped match_next for m4: no longer next');

    await day.start('10:31', 'm2');
    await day.until('10:32');
    expect(day.readBy('m4-red')).toEqual([['10:31:15', NEXT]]);
  });

  it('a bout the table skips stops being next once two later ones have started (ruling 1708)', async () => {
    const day = pisteDay([...MORNING(), boutRow('m6', '11:20')]);
    await day.start('10:31', 'm1');
    await day.start('10:41', 'm3'); // m2 is skipped.
    await day.start('10:51', 'm4');
    await day.until('11:00');

    expect(day.read.map(([time, who]) => [time, who])).toEqual([
      ['10:31:15', 'm2-red'],
      ['10:31:15', 'm2-blue'],
      ['10:51:15', 'm5-red'],
      ['10:51:15', 'm5-blue'],
    ]);
  });
});
