/**
 * Paul referees Pool 4 on Piste 2, bouts 4 and 5 from 11:00, after the three bouts of Pool 3 (ruling 1703).
 * Marc follows him. What their phones say as the piste runs on time, late or early.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor, type SupabaseRow } from '../common/testing/supabase-chain';
import { LOCKED_DUTY_COLUMNS } from '../modules/notifications/duties-of-bouts';
import { at, boutRow } from './alert-at-piste.fixtures';
import { BOUTS, duty, inPool, onBout, refereeDay } from './next-on-piste.referees.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('07:00')), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SOON = 'Table starts soon.';
const LATE =
  'Table starts later than planned: Piste 2 is running late, 3 bouts before. ' +
  'We will tell you when it is next.';
const NEXT = 'Table is next on Piste 2.';

describe('a duty that has not started follows its piste', () => {
  it('on time: one ring, in the words of today', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:31', 'm1');
    await day.end('10:39', 'm1');
    await day.start('10:41', 'm2');
    await day.end('10:49', 'm2');
    await day.start('10:52', 'm3');
    await day.end('10:59', 'm3');
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([['10:50:00', SOON]]);
    expect(day.readBy('marc')).toEqual([['10:50:00', 'Paul Petit referees in 10 min.']]);
  });

  it('late: told so, then told that his duty is next as the last bout of Pool 3 starts', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    await day.start('11:05', 'm2');
    await day.start('11:20', 'm3');
    await day.until('11:40');

    expect(day.readBy('paul')).toEqual([
      ['10:50:00', LATE],
      ['11:20:15', NEXT],
    ]);
    expect(day.readBy('marc')).toEqual([
      [
        '10:50:00',
        'Paul Petit referees later than planned: Piste 2 is running late, 3 bouts before. ' +
          'We will tell you when it is their turn.',
      ],
      ['11:20:15', 'Paul Petit referees next on Piste 2.'],
    ]);
  });

  it('a second lock after the late message rings nothing for the same start', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    await day.lock('10:52');
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([['10:50:00', LATE]]);
    expect(day.readBy('marc')).toHaveLength(1);
  });

  it('a duty of one bout names it', async () => {
    const bouts = BOUTS();
    const day = refereeDay(bouts, [onBout({ ...bouts[3]!, pool_id: null }, 'paul-final')]);
    Object.assign(day.bout('m4'), { pool_id: null });
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('paul')).toEqual([['10:24:15', 'Table is next on Piste 2: LSW-P4-M04.']]);
    expect(day.readBy('marc')).toEqual([
      ['10:24:15', 'Paul Petit referees next on Piste 2: LSW-P4-M04.'],
    ]);
  });

  it('says it in French first', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    await day.until('10:51');
    await day.start('11:05', 'm2');
    await day.start('11:20', 'm3');
    await day.until('11:21');

    const bodies = day.phone.send.mock.calls
      .filter(([{ endpoint }]) => /paul|marc/u.test(endpoint))
      .map(([, { body }]) => body.split(' / ')[0]);
    expect(bodies).toEqual([
      'Votre arbitrage (Table) commence plus tard que prévu : Piste 2 a du retard, 3 combats avant. Nous vous préviendrons quand ce sera votre tour.',
      'Paul Petit officie plus tard que prévu : Piste 2 a du retard, 3 combats avant. Nous vous préviendrons quand ce sera son tour.',
      'Votre arbitrage (Table) est le prochain sur Piste 2.',
      'Paul Petit officie au prochain combat sur Piste 2.',
    ]);
  });
});

describe('a duty that has started keeps its own rules (ruling 221)', () => {
  const EARLY = async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.start('10:40', 'm4');
    return day;
  };

  it('told "next" early, at work at his planned minute: silent', async () => {
    const day = await EARLY();
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([['10:24:15', NEXT]]);
    expect(day.readBy('marc')).toHaveLength(1);
  });

  it('and a small move of his last bout after that calls nobody', async () => {
    const day = await EARLY();
    await day.move('10:45', { m5: { scheduled_at: at('11:15') } });
    await day.move('10:52', { m5: { scheduled_at: at('11:18') } });
    await day.until('11:30');

    expect(day.readBy('paul')).toEqual([['10:24:15', NEXT]]);
    expect(day.readBy('marc')).toHaveLength(1);
  });

  it('his later bouts go to the afternoon: his reminder rings before them, as it does today', async () => {
    const day = await EARLY();
    await day.end('10:48', 'm4');
    await day.move('10:49', { m5: { scheduled_at: at('15:00') } });
    await day.until('15:00');

    expect(day.readBy('paul')).toEqual([
      ['10:24:15', NEXT],
      ['10:59:00', expect.stringMatching(/continues at 15:00\.$/u)],
      ['14:50:00', SOON],
    ]);
  });

  it('his second bout is next: no "next" for a duty under way', async () => {
    const day = refereeDay(BOUTS(), [duty({ pool_id: 'pool-4', status: 'assigned' })]);
    for (const id of ['m1', 'm2', 'm3']) Object.assign(day.bout(id), { status: 'completed' });
    // Locked only once his first bout has begun.
    await day.until('10:50');
    day.duties[0]!['status'] = 'confirmed';
    await day.start('10:51', 'm4');
    await day.until('10:55');

    expect(day.readBy('m5-red')).toHaveLength(1);
    expect(day.readBy('paul')).toEqual([]);
  });

  it('told "next" early, and his second bout is an hour away: silent at his planned minute', async () => {
    const day = refereeDay();
    Object.assign(day.bout('m5'), { scheduled_at: at('12:00') });
    await day.lock('08:00');
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.start('10:40', 'm4');
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([['10:24:15', NEXT]]);
  });

  it('called back to a late piste: his reminder keeps its words', async () => {
    const day = refereeDay([
      ...BOUTS(),
      inPool('pool-5', boutRow('m8', '14:20')),
      inPool('pool-5', boutRow('m9', '14:30')),
    ]);
    await day.lock('08:00');
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.start('10:40', 'm4');
    await day.end('10:48', 'm4');
    await day.move('10:49', { m5: { scheduled_at: at('15:00') } });
    await day.start('14:40', 'm8');
    await day.until('14:55');

    expect(day.readBy('paul').at(-1)).toEqual(['14:50:00', SOON]);
  });

  it('another of his bouts begins while "next" waits to be sent: it is not sent', async () => {
    const day = refereeDay();
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');
    Object.assign(day.bout('m5'), { status: 'running' });
    await day.until('10:30');

    expect(day.readBy('paul')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped referee_next for paul-4: no longer next',
    );
  });

  it('every bout of it has begun at his minute: nothing is sent', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    // Started on another tablet than the one that tells the piste: no step.
    for (const id of ['m4', 'm5']) Object.assign(day.bout(id), { status: 'completed' });
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped referee_starting for paul-4: in play, over or gone',
    );
  });
});

describe('who is not told', () => {
  it('a referee whose board is unlocked, as the piste moves on and as the message fires', async () => {
    const planned = refereeDay(BOUTS(), [duty({ pool_id: 'pool-4', status: 'assigned' })]);
    await planned.start('10:24', 'm3');
    for (const id of ['m1', 'm2']) Object.assign(planned.bout(id), { status: 'completed' });
    await planned.step.tellNextOf(['m3']);
    await planned.until('10:30');
    expect(planned.readBy('paul')).toEqual([]);

    const locked = refereeDay();
    for (const id of ['m1', 'm2']) Object.assign(locked.bout(id), { status: 'completed' });
    await locked.start('10:24', 'm3');
    locked.duties[0]!['status'] = 'assigned';
    await locked.until('10:30');
    expect(locked.readBy('paul')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped referee_next for paul-4: no longer wanted',
    );
  });

  it('after a break, one who was not promised it', async () => {
    const afternoon = BOUTS().map((row) =>
      row['id'] === 'm4' || row['id'] === 'm5'
        ? { ...row, scheduled_at: at(row['id'] === 'm4' ? '14:00' : '14:10') }
        : row,
    );
    const day = refereeDay(afternoon);
    await day.lock('08:00');
    await day.start('10:31', 'm1');
    await day.start('10:41', 'm2');
    await day.start('10:52', 'm3');
    await day.end('11:00', 'm3');
    await day.until('14:00');

    expect(day.readBy('paul')).toEqual([['13:50:00', SOON]]);
  });

  it('one whose follow is switched off', async () => {
    const day = refereeDay();
    day.follows[0]!['notify_referee_start'] = false;
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('paul')).toHaveLength(1);
    expect(day.readBy('marc')).toEqual([]);
  });
});

describe('the message that his duty moved', () => {
  it('took the place of his reminder: "next" does not ring for the same start', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:10', 'm1');
    // His Pool goes from 11:00 to 10:40, at 10:31: the message goes at once, alone (ruling K2).
    for (const id of ['m2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.move('10:31', {
      m4: { scheduled_at: at('10:40') },
      m5: { scheduled_at: at('10:50') },
    });
    Object.assign(day.bout('m3'), { scheduled_at: at('10:35') });
    await day.start('10:35', 'm3');
    await day.until('10:42');

    expect(day.readBy('paul')).toEqual([
      ['10:31:00', expect.stringMatching(/now starts at 10:40\.$/u)],
    ]);
  });
});

describe('a round held bout by bout, on two pistes', () => {
  const swiss = (row: SupabaseRow) => ({
    ...row,
    pool_id: null,
    swiss_round_id: 'round-1',
    phase_id: 'phase-1',
  });
  const four = {
    lice_id: 'piste-4',
    lices: { name: 'Piste 4', events: { timezone: 'Europe/Paris' } },
  };
  /** His duty opens at 11:00 on Piste 4 with bout 7; bout 4, on Piste 2, is five minutes later. */
  const round = () => {
    const bouts = [
      boutRow('m1', '10:40', { status: 'completed' }),
      swiss(boutRow('m4', '11:05')),
      boutRow('m5', '10:30', four),
      boutRow('m6', '10:40', four),
      swiss(boutRow('m7', '11:00', four)),
    ];
    return refereeDay(bouts, [onBout(bouts[1]!, 'r-4'), onBout(bouts[4]!, 'r-7')]);
  };

  it('opens with its first bout, on that piste', async () => {
    const day = round();
    // Piste 2 comes to his second bout first: that is not where his duty opens.
    await day.write('10:41', 'm1', {});
    await day.until('10:42');
    expect(day.readBy('m4-red')).toHaveLength(1);
    expect(day.readBy('paul')).toEqual([]);
    expect([...day.queue.jobs.keys()].filter((id) => id.includes('referee_next'))).toEqual([]);

    Object.assign(day.bout('m5'), { status: 'completed' });
    await day.start('10:43', 'm6');
    await day.until('10:45');
    expect(day.readBy('paul')).toEqual([['10:43:15', 'Table is next on Piste 4.']]);
  });

  it('and it is that piste his planned alert reads', async () => {
    const day = round();
    await day.lock('08:00');
    await day.start('10:49', 'm5');
    await day.until('10:51');

    expect(day.readBy('paul')).toEqual([
      ['10:50:00', LATE.replace('Piste 2', 'Piste 4').replace('3', '2')],
    ]);
  });
});

describe('the reads', () => {
  it('asks for the locked duties of the next bout, whole', async () => {
    const day = refereeDay();
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');

    expect(new Set(selectsFor(day.db.from, 'referee_assignments'))).toEqual(
      new Set([LOCKED_DUTY_COLUMNS]),
    );
    const asked = filtersFor(day.db.from, 'referee_assignments', 'eq');
    expect(new Set(asked.map((filter) => filter.join(' = ')))).toEqual(
      new Set(['status = confirmed']),
    );
    expect(filtersFor(day.db.from, 'referee_assignments', 'in')).toContainEqual([
      'pool_id',
      ['pool-4'],
    ]);
  });
});
