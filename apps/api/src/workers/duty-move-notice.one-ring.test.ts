/**
 * One ring, not two (controller ruling K2, after ruling 1073): when the message that a duty moved and its
 * "starting soon" would go together, the message goes alone; when the reminder has its own minute later, both
 * go. The stories of the moves are `duty-move-notice.test.ts`'s; the rule is `duty-alert-rings.ts`'s.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, dutyRow, from, poolOf, refereeDay } from './duty-move-notice.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at('08:00')));
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const REMINDER = 'Table starts soon.';
const POOL_3 = 'Longsword Open · Pool 3 (Table)';
const POOL_5 = 'Longsword Open · Pool 5 (Table)';
const POOL_5_AT = (time: string) => from('c1', 2, time);

/** The plan locked at 09:00; what was read until `time` is forgotten. */
async function lockedUntil(time: string, day = refereeDay()) {
  await day.lock('09:00');
  await day.until(time);
  day.read.length = 0;
  return day;
}

describe('a referee at work', () => {
  it('Paul, his Pool late, gets the message alone, and nothing more for that move', async () => {
    const day = await lockedUntil('11:20');
    for (const id of ['b1', 'b2']) day.bout(id)['status'] = 'completed';
    day.bout('b3')['status'] = 'running';
    // Bouts 4 to 10 were planned from 11:06: Marie shifts them by 16 minutes, to 11:22.
    await day.move('11:20', from('b4', 7, '11:22'));
    await day.until('11:21');
    day.bout('b3')['status'] = 'completed';
    day.bout('b4')['status'] = 'running';
    // A change of piste of a later bout, then another, as bout 5 begins: no call for the bout that follows.
    await day.move('11:23', { b10: '12:34' });
    day.bout('b4')['status'] = 'completed';
    day.bout('b5')['status'] = 'running';
    await day.move('11:33', { b10: '12:34' });
    await day.until('13:00');
    expect(day.read).toEqual([['11:20', 'Paul', `Your duty in ${POOL_3} now continues at 11:22.`]]);
  });

  it('Paul, told at 11:20 that his duty continues at 11:22, hears nothing of a 3-minute shift at 11:23 (M1)', async () => {
    const day = await lockedUntil('11:20');
    for (const id of ['b1', 'b2']) day.bout(id)['status'] = 'completed';
    day.bout('b3')['status'] = 'running';
    await day.move('11:20', from('b4', 7, '11:22'));
    await day.until('11:21');
    day.bout('b3')['status'] = 'completed';
    day.bout('b4')['status'] = 'running';
    // The ring runs late again: bouts 5 to 10 go 3 minutes later, bout 5 from 11:34 to 11:37.
    await day.move('11:23', from('b5', 6, '11:37'));
    await day.until('13:00');
    expect(day.read).toEqual([['11:20', 'Paul', `Your duty in ${POOL_3} now continues at 11:22.`]]);
  });
});

/** One rule, under way or not: the reminder gives way only to a message that reached the referee (m1, m2). */
describe('the reminder gives way only to a message that reached the referee', () => {
  it('Paul at work, "Schedule changes" switched off, hears the reminder of the 16-minute shift', async () => {
    const day = await lockedUntil('11:20');
    day.switches.push({ user_id: 'u-paul', enabled: true, schedule_changes: false });
    for (const id of ['b1', 'b2']) day.bout(id)['status'] = 'completed';
    day.bout('b3')['status'] = 'running';
    await day.move('11:20', from('b4', 7, '11:22'));
    await day.until('13:00');
    expect(day.read).toEqual([['11:20', 'Paul', REMINDER]]);
  });

  it('Zoé, given Pool 3 under way at a lock three minutes before her bout, hears the reminder', async () => {
    const day = refereeDay([
      dutyRow('zoe-3', 'gp-zoe', { pool_id: 'pool-3', pools: poolOf('Pool 3') }),
    ]);
    for (const id of ['b1', 'b2', 'b3']) day.bout(id)['status'] = 'completed';
    day.bout('b4')['status'] = 'running';
    // Bout 5 is at 11:18.
    await day.lock('11:15');
    await day.until('13:00');
    expect(day.read).toEqual([['11:15', 'Zoé', REMINDER]]);
  });
});

describe('a reader whose reminder rings 15 minutes before', () => {
  it('Zoé: her Pool moved at 13:20 from 14:00 to 13:40, the message comes at 13:25, alone (n1)', async () => {
    const day = await lockedUntil('13:00');
    day.switches.push({ user_id: 'u-zoe', enabled: true, referee_starting_minutes_before: '15' });
    await day.move('13:20', POOL_5_AT('13:40'));
    await day.until('14:30');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([
      ['13:25', 'Zoé', `Your duty in ${POOL_5} now starts at 13:40.`],
    ]);
  });
});

describe('the same start', () => {
  it('a message for 13:40 does not remove a reminder set meanwhile for 13:50 (m3)', async () => {
    const day = await lockedUntil('13:00');
    await day.move('13:30', POOL_5_AT('13:40'));
    // A retime in the same second set Zoé's reminder again, for 13:50, while the message tells 13:40.
    const reminder = [...day.queue.jobs.values()].find(
      ({ data }) => data.kind === 'referee_starting' && data.userId === 'u-zoe',
    )!;
    reminder.data.startsAt = at('13:50');
    await day.until('13:31');
    expect(day.read).toEqual([
      ['13:30', 'Zoé', `Your duty in ${POOL_5} now starts at 13:40.`],
      ['13:30', 'Zoé', REMINDER],
    ]);
  });
});

describe('a duty that has not started', () => {
  it('Zoé, her Pool moved at 13:30 from 14:00 to 13:40, gets the message alone', async () => {
    const day = await lockedUntil('13:00');
    await day.move('13:30', POOL_5_AT('13:40'));
    await day.move('13:32', POOL_5_AT('13:40'));
    await day.until('14:30');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([
      ['13:30', 'Zoé', `Your duty in ${POOL_5} now starts at 13:40.`],
    ]);
  });

  it('still rings at once when no message goes: a Pool placed at 13:55 for 14:00 (ruling 221)', async () => {
    const day = refereeDay();
    for (const id of ['c1', 'c2']) day.bout(id)['scheduled_at'] = null;
    await lockedUntil('13:00', day);
    await day.move('13:55', POOL_5_AT('14:00'));
    await day.until('14:30');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([['13:55', 'Zoé', REMINDER]]);
  });

  it('gets both when the reminder has its own minute later: the message at 11:10, the reminder at 15:50', async () => {
    const day = await lockedUntil('11:00');
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.until('17:00');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([
      ['11:10', 'Zoé', `Your duty in ${POOL_5} now starts at 16:00.`],
      ['15:50', 'Zoé', REMINDER],
    ]);
  });

  it('gets the reminder when the message reached nobody: its switch is off', async () => {
    const day = await lockedUntil('13:00');
    day.switches.push({ user_id: 'u-zoe', enabled: true, schedule_changes: false });
    await day.move('13:30', POOL_5_AT('13:40'));
    await day.until('14:30');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([['13:30', 'Zoé', REMINDER]]);
  });
});
