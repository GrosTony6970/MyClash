/**
 * Marc follows Alice, who fights the bout planned at 11:00 on Piste 2 (`m4-red`). He reads what she reads, with
 * her name (rulings 1701, 1702).
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../common/testing/supabase-chain';
import { at, boutRow, type Follow } from './alert-at-piste.fixtures';
import { EARLY, MORNING, pisteDay } from './next-on-piste.fixtures';
import { newSideKey } from './notification-scheduler.worker';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('07:00')), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SOON = 'Alice m4-red fights in 10 min - LSW-P4-M04 vs Ana m4-blue on Piste 2.';
const NEXT = 'Alice m4-red is next on Piste 2: LSW-P4-M04.';
const LATE =
  'Alice m4-red fights later than planned: Piste 2 is running late, 3 bouts before. ' +
  'We will tell you when it is their turn.';
const MARC: Follow[] = [['marc', 'm4-red']];

describe('who follows a Fighter', () => {
  it('on a piste that is on time: one ring, in the words of today', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    await day.start('10:52', 'm3');
    await day.end('11:02', 'm3');
    await day.until('12:00');

    expect(day.readBy('marc')).toEqual([['10:50:00', SOON]]);
  });

  it('on a late piste: told so, then told that she is next', async () => {
    const day = pisteDay(MORNING(), {}, MARC);
    await day.plan();
    await day.start('10:48', 'm1');
    await day.end('10:58', 'm1');
    await day.start('11:05', 'm2');
    await day.start('11:20', 'm3');
    await day.until('12:00');

    expect(day.readBy('marc')).toEqual([
      ['10:50:00', LATE],
      ['11:20:15', NEXT],
    ]);
  });

  it('on an early piste: told that she is next, and nothing at the planned minute', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    await day.start('10:24', 'm3');
    await day.until('10:55');

    expect(day.readBy('marc')).toEqual([['10:24:15', NEXT]]);
  });

  it('says it in French too', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.start('10:24', 'm3');
    const send = vi.spyOn(day.phone, 'send');
    await day.until('10:25');

    const bodies = send.mock.calls.map(([, message]) => message.body);
    expect(bodies).toContain(
      `Prochain combat sur Piste 2, avec Alice m4-red : LSW-P4-M04. / ${NEXT}`,
    );
  });

  it('although she is fighting on that piste now: he is not there', async () => {
    const twice = EARLY().map((row) =>
      row['id'] === 'm3' ? { ...row, blue_registration_id: 'reg-m4-red' } : row,
    );
    const day = pisteDay(twice, {}, MARC);
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('m4-red')).toEqual([]);
    expect(day.readBy('marc')).toEqual([['10:24:15', NEXT]]);
  });

  it('of both Fighters: one ring', async () => {
    // The blue side's first in the table: the name is the red side's, as in his planned alert.
    const day = pisteDay(EARLY(), {}, [['marc', 'm4-blue'], ...MARC]);
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('marc')).toEqual([['10:24:15', NEXT]]);
  });

  it('a Fighter who follows her opponent reads her own message, and the one about him', async () => {
    const day = pisteDay(EARLY(), {}, [['m4-blue', 'm4-red']]);
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('m4-blue').map(([, words]) => words)).toEqual([
      'You are next on Piste 2: LSW-P4-M04.',
      NEXT,
    ]);
  });
});

describe('the follow decides', () => {
  it('its switch is off: nothing is queued for him', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    day.follows[0]!['notify_match_start'] = false;
    await day.start('10:24', 'm3');

    expect([...day.queue.jobs.keys()].filter((id) => id.includes('follow'))).toEqual([]);
  });

  it('he unfollows her while the message waits: it is not sent', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.start('10:24', 'm3');
    day.follows.length = 0;
    await day.until('10:30');

    expect(day.readBy('marc')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped follow_match_next for m4: no longer wanted',
    );
  });

  it('asks for the follows of the two Fighters, with the switch on', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.start('10:24', 'm3');

    expect(selectsFor(day.db.from, 'follows')).toEqual([
      'followed_person_id, follower_user_id, notify_match_start',
    ]);
    expect(filtersFor(day.db.from, 'follows', 'in')).toEqual([
      ['followed_person_id', ['p-m4-red', 'p-m4-blue']],
    ]);
    expect(filtersFor(day.db.from, 'follows', 'eq')).toEqual([['notify_match_start', true]]);
    expect(selectsFor(day.db.from, 'registrations')).toContain(
      'id, person_id, persons ( given_name, family_name )',
    );
  });
});

describe('the rows of the table, for his planned alert', () => {
  it.each(['running', 'completed'])('her bout is %s: nothing is sent', async (status) => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    Object.assign(day.bout('m4'), { status });
    await day.until('11:00');

    expect(day.readBy('marc')).toEqual([]);
  });

  it('her bout is on no piste: the words that were queued', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    Object.assign(day.bout('m4'), { lice_id: null, lices: null });
    await day.until('11:00');

    expect(day.readBy('marc')).toEqual([['10:50:00', SOON]]);
  });
});

describe('one kind of reader does not stop the next', () => {
  it("the Fighters' messages cannot be queued: he is told all the same, and the log says so", async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const day = pisteDay(EARLY(), {}, MARC);
    const add = day.queue.add.getMockImplementation()!;
    day.queue.add.mockImplementation(async (name, data, opts) => {
      if (data.kind === 'match_next') throw new Error('queue down');
      return add(name, data, opts);
    });
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('marc')).toEqual([['10:24:15', NEXT]]);
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
      expect.stringMatching(/^Next on piste piste-2: its Fighters were not all told: /u),
    ]);
  });
});

describe('another Fighter takes her place', () => {
  it('and he follows both: he is told of the second one too', async () => {
    const day = pisteDay(EARLY(), {}, [...MARC, ['marc', 'm5-red']]);
    await day.plan();
    await day.start('10:24', 'm3');
    await day.until('10:30');
    Object.assign(day.bout('m4'), { red_registration_id: 'reg-m5-red' });
    await day.seam.refreshNames([{ matchId: 'm4', registrationId: 'reg-m5-red' }]);
    await day.settled();
    await day.until('10:35');

    expect(day.readBy('marc')).toEqual([
      ['10:24:15', NEXT],
      ['10:30:15', 'Ana m5-red is next on Piste 2: LSW-P4-M04.'],
    ]);
  });
});

describe('he taps a switch on her card', () => {
  const lunch = () => [
    boutRow('m1', '11:46'),
    boutRow('m2', '11:56'),
    boutRow('m4', '14:00'),
    boutRow('m5', '14:10'),
  ];

  it('after "her piste is late, we will tell you": the promise is kept (ruling 1706)', async () => {
    const day = pisteDay(lunch(), {}, MARC);
    await day.plan();
    await day.start('13:49', 'm1');
    await day.until('14:05');
    await day.followers.cancelMatchStarting('m4', 'u-marc');
    await day.followers.scheduleMatchStartingMany(['m4'], new Date(), 'u-marc');
    await day.start('14:20', 'm2');
    await day.until('14:30');

    expect(day.readBy('marc').map(([time]) => time)).toEqual(['13:50:00', '14:20:15']);
  });

  it('after "she fights in 10 min", her time just gone: no second ring while the plan holds', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    await day.start('10:52', 'm3');
    await day.until('11:01');
    await day.followers.cancelMatchStarting('m4', 'u-marc');
    await day.followers.scheduleMatchStartingMany(['m4'], new Date(), 'u-marc');
    await day.end('11:02', 'm3');
    await day.until('11:10');

    expect(day.readBy('marc')).toEqual([['10:50:00', SOON]]);
  });

  it('his alert that still waits goes with the follow', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    await day.followers.cancelMatchStarting('m4', 'u-marc');
    await day.until('11:00');

    expect(day.readBy('marc')).toEqual([]);
  });
});

describe('the memory of his planned alert', () => {
  it('the name of her opponent arrives after it rang: it does not ring again', async () => {
    const day = pisteDay(EARLY(), {}, MARC);
    await day.plan();
    await day.until('10:51');
    await day.followers.scheduleMatchStartingMany(['m4'], new Date(), undefined, {
      newSides: new Set([newSideKey('m4', 'reg-m4-blue')]),
    });
    await day.until('11:00');

    expect(day.readBy('marc')).toEqual([['10:50:00', SOON]]);
  });
});
