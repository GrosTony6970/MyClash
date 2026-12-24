/**
 * Paul and Marc's day again (`next-on-piste.referees.test.ts`), when Paul is at work already: on the piste of his
 * next duty (ruling 1709), or in the duty itself (rulings 221, 1073). And when nobody has come to it yet,
 * although one of its bouts is over.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const NEXT = 'Table is next on Piste 2.';
const MARC_SOON = 'Paul Petit referees in 10 min.';
const MARC_NEXT = 'Paul Petit referees next on Piste 2.';
const POOL_3 = () => duty({ pool_id: 'pool-3' }, 'paul-3');

describe('a referee who works on that piste already (ruling 1709)', () => {
  it('Pool 3, then Pool 4, on one piste: his phone rings before the first one only', async () => {
    const day = refereeDay(BOUTS(), [POOL_3(), duty()]);
    await day.lock('08:00');
    await day.start('10:31', 'm1');
    await day.end('10:39', 'm1');
    await day.start('10:41', 'm2');
    // His planned minute for Pool 4, 10:50, falls between two bouts: he is there all the same.
    await day.end('10:49', 'm2');
    await day.start('10:52', 'm3');
    await day.end('10:59', 'm3');
    await day.until('11:05');

    expect(day.readBy('paul')).toEqual([['10:20:00', SOON]]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped referee_starting for paul-4: at work on that piste',
    );
    // Nothing is even queued for him.
    const queued = [...day.queue.jobs.keys()];
    expect(queued.filter((id) => id.startsWith('notification.referee_next.'))).toEqual([]);
    // Marc is not at that table: he hears of both duties.
    expect(day.readBy('marc').map(([time]) => time)).toEqual(['10:20:00', '10:50:00']);
  });

  it('on a late piste, neither the late message nor "next"; his followers get both', async () => {
    const day = refereeDay(BOUTS(), [POOL_3(), duty()]);
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    await day.end('10:58', 'm1');
    await day.start('11:05', 'm2');
    await day.end('11:15', 'm2');
    await day.start('11:20', 'm3');
    await day.end('11:28', 'm3');
    await day.until('11:40');

    expect(day.readBy('paul')).toEqual([['10:20:00', SOON]]);
    expect(day.readBy('marc').at(-1)).toEqual(['11:20:15', MARC_NEXT]);
  });

  it('who did one bout and left since is told: his planned ring had been held back', async () => {
    const bouts = BOUTS();
    const day = refereeDay(bouts, [onBout(bouts[0]!, 'paul-m1'), duty()]);
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    await day.end('10:58', 'm1');
    // Bouts 2 and 3 have another referee.
    await day.start('11:05', 'm2');
    await day.end('11:15', 'm2');
    await day.start('11:20', 'm3');
    await day.until('11:40');

    expect(day.readBy('paul')).toEqual([
      ['10:20:00', 'Table starts soon for LSW-P4-M01.'],
      ['11:20:15', NEXT],
    ]);
  });

  it('put on the bout in play while "next" waits to be sent: it is not sent', async () => {
    const other = duty({ pool_id: 'pool-3', person_id: 'gp-anna' }, 'pool-3-crew');
    const day = refereeDay(BOUTS(), [other, duty()]);
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');
    day.duties[0]!['person_id'] = 'gp-paul';
    await day.until('10:30');

    expect(day.readBy('paul')).toEqual([]);
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      'Dropped referee_next for paul-4: at work on that piste',
    );
  });

  it('a break between his two duties: he is not there any more, and his planned ring comes', async () => {
    const day = refereeDay(BOUTS(), [POOL_3(), duty()]);
    Object.assign(day.bout('m4'), { scheduled_at: at('14:00') });
    Object.assign(day.bout('m5'), { scheduled_at: at('14:10') });
    await day.lock('08:00');
    for (const [start, end, id] of [
      ['10:31', '10:39', 'm1'],
      ['10:41', '10:49', 'm2'],
      ['10:52', '10:59', 'm3'],
    ] as const) {
      await day.start(start, id);
      await day.end(end, id);
    }
    await day.until('14:00');

    expect(day.readBy('paul')).toEqual([
      ['10:20:00', SOON],
      ['13:50:00', SOON],
    ]);
  });
});

/** Pool 3, then Pool 4, for the same referee: `Paul` in `BOTH()`. */
const BOTH = async () => {
  const day = refereeDay(BOUTS(), [POOL_3(), duty()]);
  await day.lock('08:00');
  return day;
};

describe('he is there, whatever his own planned minute finds (the second look at this slice)', () => {
  it('an early piste: his Pool 4 has begun when its planned minute comes', async () => {
    const day = await BOTH();
    await day.start('10:10', 'm1');
    await day.start('10:17', 'm2');
    await day.start('10:24', 'm3');
    await day.end('10:38', 'm3');
    await day.start('10:40', 'm4');
    await day.until('11:00');

    expect(day.readBy('paul')).toEqual([]);
  });

  it('a second lock and a small move, once his Pool 4 has begun: still silent', async () => {
    const day = await BOTH();
    await day.start('10:31', 'm1');
    await day.end('10:39', 'm1');
    await day.start('10:41', 'm2');
    await day.end('10:49', 'm2');
    await day.start('10:52', 'm3');
    await day.end('10:59', 'm3');
    await day.start('11:00', 'm4');
    await day.move('11:03', { m5: { scheduled_at: at('11:13') } });
    await day.lock('11:04');
    await day.until('11:12');

    expect(day.readBy('paul')).toEqual([['10:20:00', SOON]]);
  });

  it('the bout before was forfeited from afar: the last one he refereed says he is there', async () => {
    const day = await BOTH();
    await day.end('08:10', 'm3', { end_reason: 'forfeit' });
    await day.start('10:31', 'm1');
    await day.end('10:39', 'm1');
    await day.start('10:41', 'm2');
    await day.end('10:49', 'm2');
    await day.until('10:55');

    expect(day.readBy('paul')).toEqual([['10:20:00', SOON]]);
  });

  it('a no-show entered at the table, and a piste run on paper: he is there', async () => {
    const day = await BOTH();
    await day.end('10:38', 'm1');
    await day.end('10:47', 'm2');
    await day.end('10:53', 'm3', { end_reason: 'forfeit' });
    await day.until('10:56');

    expect(day.readBy('paul')).toEqual([['10:20:00', SOON]]);
  });

  it('the piste is an hour early, and waits: he may have left, and his planned ring comes', async () => {
    const day = await BOTH();
    for (const [start, end, id] of [
      ['09:30', '09:38', 'm1'],
      ['09:40', '09:48', 'm2'],
      ['09:50', '10:00', 'm3'],
    ] as const) {
      await day.start(start, id);
      await day.end(end, id);
    }
    await day.until('10:55');

    expect(day.readBy('paul')).toEqual([['10:50:00', SOON]]);
  });

  it('the morning runs into his lunch break: held back at 13:50, told as its last bout ends', async () => {
    const day = refereeDay(BOUTS(), [POOL_3(), duty()]);
    Object.assign(day.bout('m4'), { scheduled_at: at('14:00') });
    Object.assign(day.bout('m5'), { scheduled_at: at('14:10') });
    await day.lock('08:00');
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('13:45', 'm3');
    await day.end('13:55', 'm3');
    await day.until('14:00');

    expect(day.readBy('paul').at(-1)).toEqual(['13:55:15', NEXT]);
    expect(day.readBy('paul').map(([time]) => time)).not.toContain('13:50:00');
  });
});

/** Told "next" at 10:24 for 11:00, at work since 10:40; bout 4 is over at 10:48. */
async function atWork(day = refereeDay()) {
  await day.lock('08:00');
  await day.start('10:10', 'm1');
  await day.start('10:17', 'm2');
  await day.start('10:24', 'm3');
  await day.start('10:40', 'm4');
  await day.end('10:48', 'm4');
  return day;
}

describe('a duty under way, told "next" before: the bouts left move (ruling 1073)', () => {
  it('by 20 minutes: he and his followers are called again', async () => {
    const day = await atWork();
    await day.move('10:49', { m5: { scheduled_at: at('11:30') } });
    await day.until('11:30');

    expect(day.readBy('paul')).toEqual([
      ['10:24:15', NEXT],
      ['10:59:00', expect.stringMatching(/continues at 11:30\.$/u)],
      ['11:20:00', SOON],
    ]);
    expect(day.readBy('marc')).toEqual([
      ['10:24:15', MARC_NEXT],
      ['11:20:00', MARC_SOON],
    ]);
  });

  it('by 10 minutes twice: the second move makes 20, and calls', async () => {
    const day = await atWork();
    await day.move('10:49', { m5: { scheduled_at: at('11:20') } });
    // Silent at 11:10: ten minutes are no move. What he knows stays what "next" told him.
    await day.move('11:12', { m5: { scheduled_at: at('11:30') } });
    await day.until('11:30');

    expect(day.readBy('marc')).toEqual([
      ['10:24:15', MARC_NEXT],
      ['11:20:00', MARC_SOON],
    ]);
  });

  it('a bout that "next" did not know is given to him: he is called for it', async () => {
    const day = refereeDay([...BOUTS(), inPool('pool-5', boutRow('m6', '11:25'))]);
    await atWork(day);
    await day.start('11:11', 'm5');
    await day.end('11:12', 'm5');
    Object.assign(day.bout('m6'), { pool_id: 'pool-4' });
    await day.move('11:13', { m6: { scheduled_at: at('11:25') } });
    await day.until('11:30');

    expect(day.readBy('marc').at(-1)).toEqual(['11:15:00', MARC_SOON]);
  });

  it('his next bout is on another piste: silent at his planned minute, he is at work', async () => {
    const round = (row: Record<string, unknown>) => ({
      ...row,
      pool_id: null,
      swiss_round_id: 'round-1',
      phase_id: 'phase-1',
    });
    const four = {
      lice_id: 'piste-4',
      lices: { name: 'Piste 4', events: { timezone: 'Europe/Paris' } },
    };
    const bouts = [
      boutRow('m6', '10:40', four),
      round(boutRow('m7', '11:00', four)),
      round(boutRow('m4', '11:05')),
    ];
    const day = refereeDay(bouts, [onBout(bouts[1]!, 'r-7'), onBout(bouts[2]!, 'r-4')]);
    await day.lock('08:00');
    await day.start('10:41', 'm6');
    await day.end('10:44', 'm6');
    await day.start('10:45', 'm7');
    await day.until('11:04');

    expect(day.readBy('paul')).toEqual([['10:41:15', 'Table is next on Piste 4.']]);
  });
});

describe('one of its bouts is over', () => {
  const LATE_DAY = async (columns: Record<string, unknown>) => {
    const day = refereeDay();
    await day.lock('08:00');
    const ended = { status: 'completed', started_at: null, ended_at: at('08:10') };
    Object.assign(day.bout('m5'), { ...ended, ...columns });
    await day.start('10:48', 'm1');
    await day.start('11:05', 'm2');
    await day.start('11:20', 'm3');
    await day.until('11:40');
    return day;
  };

  it.each(['forfeit', 'black_card'])(
    'by %s, before anybody came: the duty still follows its piste',
    async (reason) => {
      const day = await LATE_DAY({ end_reason: reason });

      expect(day.readBy('paul').map(([time]) => time)).toEqual(['10:50:00', '11:20:15']);
      expect(day.readBy('paul')[1]![1]).toBe(NEXT);
    },
  );

  it('his first one, by a no-show entered at the table: he came, and is not called to the second', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:31', 'm1');
    await day.end('10:39', 'm1');
    await day.start('10:41', 'm2');
    await day.end('10:49', 'm2');
    await day.start('10:52', 'm3');
    await day.end('11:02', 'm3');
    await day.end('11:06', 'm4', { end_reason: 'forfeit' });
    await day.until('11:20');

    expect(day.readBy('paul')).toEqual([['10:50:00', SOON]]);
    expect(day.readBy('marc')).toHaveLength(1);
  });

  it('by a result typed by hand: somebody refereed it, so the duty has begun', async () => {
    const day = await LATE_DAY({ end_reason: null });

    expect(day.readBy('paul')).toEqual([['10:50:00', SOON]]);
  });
});

describe('the board changes around the bout before', () => {
  it('unlocked at his planned minute, locked again after his start has passed: he is told "next"', async () => {
    const day = refereeDay();
    await day.lock('08:00');
    await day.start('10:48', 'm1');
    day.duties[0]!['status'] = 'assigned';
    await day.until('11:00');
    expect(day.readBy('paul')).toEqual([]);

    await day.lock('11:05');
    await day.start('11:06', 'm2');
    await day.start('11:20', 'm3');
    await day.until('11:30');
    expect(day.readBy('paul')).toEqual([['11:20:15', NEXT]]);
  });

  it('his two bouts change places while "next" waits: he is told all the same', async () => {
    const day = refereeDay();
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');
    Object.assign(day.bout('m4'), { scheduled_at: at('11:10') });
    Object.assign(day.bout('m5'), { scheduled_at: at('11:00') });
    await day.until('10:30');

    expect(day.readBy('paul')).toEqual([['10:24:15', NEXT]]);
  });

  it('who follows him from the People hub is told too', async () => {
    const day = refereeDay(BOUTS(), [duty()], {
      follows: { rows: [] },
      directory_follows: {
        rows: [
          {
            follower_user_id: 'u-marc',
            followed_global_person_id: 'gp-paul',
            notify_referee_start: true,
          },
        ],
      },
      events: { rows: [{ id: 'event-1', event_kind: 'standard', organization_id: 'org-1' }] },
    });
    for (const id of ['m1', 'm2']) Object.assign(day.bout(id), { status: 'completed' });
    await day.start('10:24', 'm3');
    await day.until('10:30');

    expect(day.readBy('marc')).toEqual([['10:24:15', MARC_NEXT]]);
  });
});
