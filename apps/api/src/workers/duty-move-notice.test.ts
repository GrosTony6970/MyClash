/**
 * A referee whose bouts move is told once, and called again before the new time (operator ruling 1073).
 *
 * Paul has refereed five bouts of Pool 3. At 11:00 Marie moves the last five from 11:30 to 15:00. Zoé's Pool 5
 * has not started, and Marie moves it from 14:00 to 16:00. Both get the message, and both the reminder.
 * The whole way is real: the seam of every retime, the scheduler, the queue's rules and the worker, on one
 * clock (`duty-move-notice.fixtures.ts`). `day.read` is what each reader got, and when.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../common/testing/supabase-chain';
import { DUTY_ALERT_KEPT } from './duty-alert-rings';
import { at, boutRow, from, refereeDay } from './duty-move-notice.fixtures';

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

/** The plan locked at 09:00; at 11:00 Paul has refereed bouts 1 to 5. */
async function lockedDay(...args: Parameters<typeof refereeDay>) {
  const day = refereeDay(...args);
  await day.lock('09:00');
  return day;
}
async function atEleven() {
  const day = await lockedDay();
  await day.until('11:00');
  for (const id of ['b1', 'b2', 'b3', 'b4', 'b5']) day.bout(id)['status'] = 'completed';
  day.read.length = 0;
  return day;
}
/** Bouts 6 to 10 of Pool 3, from this hour. */
const lastFive = (time: string) => from('b6', 5, time);
const NO_TIME = { b6: null, b7: null, b8: null, b9: null, b10: null };
const POOL_5_AT = (time: string) => from('c1', 2, time);

describe('the ruling', () => {
  it('Paul, at work, and Zoé, who has not started, get the message and then the reminder', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('15:00'), ...POOL_5_AT('16:00') });
    await day.until('18:00');
    expect(day.read).toEqual([
      ['11:10', 'Paul', `Your duty in ${POOL_3} now continues at 15:00.`],
      ['11:10', 'Zoé', `Your duty in ${POOL_5} now starts at 16:00.`],
      ['14:50', 'Paul', REMINDER],
      ['15:50', 'Zoé', REMINDER],
    ]);
  });

  it('says it in French, then in English, under "Schedule changes"', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('15:00'), ...POOL_5_AT('16:00') });
    await day.until('11:20');
    expect(day.phone.send.mock.calls.map(([, payload]) => payload)).toEqual([
      expect.anything(),
      expect.objectContaining({
        title: "Affectation d'arbitrage déplacée / Referee assignment moved",
        body:
          `Nouvel horaire : votre arbitrage, ${POOL_3}, reprend à 15:00. / ` +
          `Your duty in ${POOL_3} now continues at 15:00.`,
      }),
      expect.objectContaining({
        body:
          `Nouvel horaire : votre arbitrage, ${POOL_5}, commence à 16:00. / ` +
          `Your duty in ${POOL_5} now starts at 16:00.`,
      }),
    ]);
  });

  it('goes to the account’s own address when no phone is set up, and to nobody whose switch is off', async () => {
    const day = await atEleven();
    day.phones.length = 0;
    day.switches.push({ user_id: 'u-paul', enabled: true, schedule_changes: false });
    await day.move('11:00', { ...lastFive('15:00'), ...POOL_5_AT('16:00') });
    await day.until('11:20');
    expect(day.read).toEqual([
      ['11:10', 'u-zoe@example.test', `Your duty in ${POOL_5} now starts at 16:00.`],
    ]);
    expect(day.db.rpc.mock.calls).toEqual([
      ['account_emails', { p_user_ids: ['u-paul'] }],
      ['account_emails', { p_user_ids: ['u-zoe'] }],
    ]);
  });

  it('tells the referee alone: the followers get the reminder only', async () => {
    const day = await atEleven();
    await day.move('11:00', lastFive('15:00'));
    expect(day.followers.scheduleRefereeDutiesStarting).toHaveBeenCalledTimes(1);
    const moved = [...day.queue.jobs.values()].filter((job) => job.data.dutyMove);
    expect(moved.map((job) => job.data.userId)).toEqual(['u-paul']);
  });
});

describe('from how big a move', () => {
  it.each<[string, string, string[]]>([
    ['14:14', '14 minutes later', []],
    ['13:46', '14 minutes earlier', []],
    ['14:15', '15 minutes later', [`Your duty in ${POOL_5} now starts at 14:15.`]],
    ['13:45', '15 minutes earlier', [`Your duty in ${POOL_5} now starts at 13:45.`]],
  ])('Pool 5 goes to %s, %s', async (time, _, words) => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT(time));
    await day.until('12:00');
    expect(day.read.map(([, , said]) => said)).toEqual(words);
    // The reminder follows, whatever the move.
    await day.until('16:00');
    expect(day.read.at(-1)?.[2]).toBe(REMINDER);
  });

  it('a ring ten minutes late sends nothing, to whoever is at work too', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('11:40'), ...POOL_5_AT('14:10') });
    await day.until('13:00');
    expect(day.read).toEqual([]);
  });

  it('small moves that add up to 15 minutes are told: a message dropped told nobody', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('11:40'), ...POOL_5_AT('14:10') });
    await day.move('11:20', { ...lastFive('11:50'), ...POOL_5_AT('14:20') });
    await day.until('13:00');
    // 20 minutes after the alert that rang, Paul is called again: that is the reminder's own rule.
    expect(day.read).toEqual([
      ['11:30', 'Paul', `Your duty in ${POOL_3} now continues at 11:50.`],
      ['11:30', 'Zoé', `Your duty in ${POOL_5} now starts at 14:20.`],
      ['11:40', 'Paul', REMINDER],
    ]);
  });

  it('Zoé’s Pool goes 14:00, 14:12, 14:24, 14:36: she is told once, of 14:24', async () => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT('14:12'));
    await day.move('11:30', POOL_5_AT('14:24'));
    await day.move('12:00', POOL_5_AT('14:36'));
    await day.until('13:00');
    expect(day.read).toEqual([['11:40', 'Zoé', `Your duty in ${POOL_5} now starts at 14:24.`]]);
  });
});

describe('once, after the last move', () => {
  it('ten moves send one message, ten minutes after the last, about where the bouts are then', async () => {
    const day = await atEleven();
    for (let n = 0; n < 10; n += 1) {
      await day.move(`11:0${n}`, { ...lastFive('15:00'), b6: `14:0${n}` });
    }
    await day.until('13:00');
    expect(day.read).toEqual([['11:19', 'Paul', `Your duty in ${POOL_3} now continues at 14:09.`]]);
  });

  it('small moves of one run add up: the first "before" is kept', async () => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT('14:10'));
    await day.move('11:05', POOL_5_AT('14:20'));
    await day.until('12:00');
    expect(day.read).toEqual([['11:15', 'Zoé', `Your duty in ${POOL_5} now starts at 14:20.`]]);
  });

  it('a move undone within the ten minutes tells nobody', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('15:00'), ...POOL_5_AT('16:00') });
    await day.move('11:05', { ...lastFive('11:30'), ...POOL_5_AT('14:00') });
    await day.until('13:00');
    expect(day.read).toEqual([['11:20', 'Paul', REMINDER]]);
  });

  it('a write that moves nothing (a piste) neither tells nor makes the message wait longer', async () => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.move('11:05', POOL_5_AT('16:00'));
    await day.until('11:10');
    expect(day.read).toHaveLength(1);
    await day.move('11:30', POOL_5_AT('16:00'));
    await day.until('13:00');
    expect(day.read).toHaveLength(1);
  });

  it('the second move of a day is told from where the first one left the bouts', async () => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT('16:00'));
    await day.move('12:00', POOL_5_AT('16:10'));
    await day.move('13:00', POOL_5_AT('14:00'));
    await day.until('13:30');
    expect(day.read.map(([time, , words]) => [time, words])).toEqual([
      ['11:10', `Your duty in ${POOL_5} now starts at 16:00.`],
      ['13:10', `Your duty in ${POOL_5} now starts at 14:00.`],
    ]);
  });

  it('two refreshes at once queue one message, from the first "before"', async () => {
    const day = await atEleven();
    for (const id of ['c1', 'c2']) day.bout(id)['scheduled_at'] = at('16:00');
    await Promise.all([day.seam.refresh(['c1']), day.seam.refresh(['c2'])]);
    await day.until('13:00');
    expect(day.read).toEqual([['11:10', 'Zoé', `Your duty in ${POOL_5} now starts at 16:00.`]]);
  });
});

describe('a time taken away', () => {
  it('and given back within the ten minutes is one move, or none', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...NO_TIME, c1: null, c2: null });
    await day.move('11:05', { ...lastFive('15:00'), ...POOL_5_AT('14:00') });
    await day.until('13:00');
    expect(day.read).toEqual([['11:15', 'Paul', `Your duty in ${POOL_3} now continues at 15:00.`]]);
  });

  it('for good is said once, and the new time once it comes, days of quiet writes between', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...NO_TIME, c1: null, c2: null });
    await day.move('11:30', { ...NO_TIME, c1: null, c2: null });
    await day.move('12:00', { ...lastFive('15:00'), ...POOL_5_AT('14:00') });
    await day.until('13:00');
    const gone = 'was moved. Its new time is not set yet.';
    expect(day.read).toEqual([
      ['11:10', 'Paul', `Your duty in ${POOL_3} ${gone}`],
      ['11:10', 'Zoé', `Your duty in ${POOL_5} ${gone}`],
      ['12:10', 'Paul', `Your duty in ${POOL_3} now continues at 15:00.`],
      ['12:10', 'Zoé', `Your duty in ${POOL_5} now starts at 14:00.`],
    ]);
  });
});

describe('what the message is about', () => {
  it('nothing when only a later bout moves: the next one is where it was', async () => {
    const day = await atEleven();
    await day.move('11:00', { b10: '17:00' });
    await day.until('11:29');
    expect(day.read).toEqual([]);
  });

  it('the bouts still to come, when one starts within the ten minutes', async () => {
    const day = await atEleven();
    await day.move('11:00', { ...lastFive('15:00'), ...POOL_5_AT('16:00') });
    day.bout('b6')['status'] = 'running';
    day.bout('c1')['status'] = 'running';
    day.bout('c2')['status'] = 'completed';
    await day.until('12:00');
    // Paul: bout 7 is next. Zoé: no bout is left to wait for.
    expect(day.read).toEqual([['11:10', 'Paul', `Your duty in ${POOL_3} now continues at 15:12.`]]);
  });

  it('the whole Pool when its bouts were made again: nobody knows the new ones', async () => {
    const day = await atEleven();
    day.bouts.splice(
      day.bouts.findIndex((row) => row['id'] === 'c1'),
      2,
      boutRow('d1', null, { pool_id: 'pool-5' }),
      boutRow('d2', null, { pool_id: 'pool-5' }),
    );
    await day.seam.refreshPools(['pool-5']);
    await day.move('11:05', from('d1', 2, '16:00'));
    await day.until('12:00');
    expect(day.read).toEqual([['11:15', 'Zoé', `Your duty in ${POOL_5} now starts at 16:00.`]]);
  });

  it('nothing when the bouts made again are placed where the Pool was', async () => {
    const day = await atEleven();
    day.bouts.splice(
      day.bouts.findIndex((row) => row['id'] === 'c1'),
      2,
      boutRow('d1', '14:00', { pool_id: 'pool-5' }),
      boutRow('d2', '14:12', { pool_id: 'pool-5' }),
    );
    await day.seam.refreshPools(['pool-5']);
    await day.until('12:00');
    expect(day.read).toEqual([]);
  });

  it('nothing the first time a Pool is ever placed: that is no move', async () => {
    const day = refereeDay();
    for (const id of ['c1', 'c2']) day.bout(id)['scheduled_at'] = null;
    await day.lock('09:00');
    await day.move('09:30', POOL_5_AT('14:00'));
    await day.until('10:00');
    expect(day.read).toEqual([]);
    await day.until('13:55');
    expect(day.read.filter(([, who]) => who === 'Zoé')).toEqual([['13:50', 'Zoé', REMINDER]]);
  });
});

describe('nobody learns it too late', () => {
  it.each<[string, string, string]>([
    ['11:17', '11:07', 'ten minutes before the new start at the latest'],
    ['11:08', '11:00', 'at once when the new start is nearer'],
    ['10:55', '11:00', 'at once when the new start is just gone'],
  ])('Pool 5 goes to %s: told at %s, %s', async (time, told) => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT(time));
    await day.until('11:40');
    // Its reminder would ring with it: the message goes alone (`duty-move-notice.one-ring.test.ts`).
    expect(day.read).toEqual([[told, 'Zoé', `Your duty in ${POOL_5} now starts at ${time}.`]]);
  });

  it('a start long gone is no news: an old plan put in order', async () => {
    const day = await atEleven();
    await day.move('11:00', POOL_5_AT('10:00'));
    await day.until('12:00');
    expect(day.read).toEqual([]);
  });
});

it('what is read when it fires: the whole duty, its names and the bouts, and what the queue keeps', async () => {
  const day = await atEleven();
  await day.move('11:00', POOL_5_AT('16:00'));
  day.db.from.mockClear();
  await day.until('11:10');
  const news = 'phases(tournaments(status, events(status, event_kind)))';
  expect(selectsFor(day.db.from, 'referee_assignments')).toEqual([
    `pools(${news}), matches(${news})`,
    'person_id, event_id, status',
    'id, person_id, role, pool_id, match_id, events ( timezone ), ' +
      'pools ( name, phases ( tournaments ( name ) ) ), ' +
      'matches ( match_number_label, pool_id, swiss_round_id, lice_id, status, pools ( name, sort_order ), ' +
      'bracket_slots ( round ), swiss_rounds ( round_number ), ' +
      'phases ( config_json, tournaments ( name, weapon ) ) )',
  ]);
  expect(selectsFor(day.db.from, 'global_persons')).toEqual(['id']);
  expect(filtersFor(day.db.from, 'global_persons', 'eq')).toEqual([
    ['id', 'gp-zoe'],
    ['claimed_by_user_id', 'u-zoe'],
  ]);
  expect(new Set(filtersFor(day.db.from, 'referee_assignments', 'eq').map(String))).toEqual(
    new Set(['id,zoe-5']),
  );
  expect(new Set(filtersFor(day.db.from, 'matches', 'in').map(String))).toEqual(
    new Set(['pool_id,pool-5']),
  );
  const [, , options] = day.queue.add.mock.calls.find(([, job]) => job.dutyMove)!;
  expect(options).toMatchObject({ removeOnComplete: DUTY_ALERT_KEPT, removeOnFail: 100 });
});
