/**
 * Is the piste late for Alice? Her bout is planned at 11:00 on Piste 2, and it is 10:50 (rulings 1701, 1702,
 * 1708).
 */
import { describe, expect, it } from 'vitest';
import { at, boutRow } from './alert-at-piste.fixtures';
import { boutsBefore, inPisteOrder, lateBy, nextUp, type PisteBout } from './piste-queue';
import type { QueueBout } from './read-piste-queue';

const HERS = boutRow('m9', '11:00');
type Before = [status: string, time: string, startedAt?: string | null, endedAt?: string];
/** The bouts before hers, in order; `startedAt` null: over with no Start (a forfeit, a result by hand). */
const queueOf = (...before: Before[]) =>
  inPisteOrder([
    ...before.map(([status, time, startedAt], index) =>
      boutRow(`m${index + 1}`, time, {
        status,
        ...(startedAt === null ? { started_at: null } : {}),
      }),
    ),
    HERS,
  ] as unknown as PisteBout[]);
const NOW = new Date(at('10:50'));

describe('how late the piste is for a bout', () => {
  it.each<[string, number, Before[]]>([
    ['nothing before hers', 0, []],
    ['the bout before is being fought', 0, [['running', '10:45']]],
    [
      'one is being fought, the next is overdue',
      2,
      [
        ['running', '10:30'],
        ['scheduled', '10:45'],
      ],
    ],
    [
      'a paused bout is in play too',
      2,
      [
        ['paused', '10:30'],
        ['scheduled', '10:45'],
      ],
    ],
    // The count she reads is every bout before hers, not only the overdue ones.
    [
      'and one more comes before hers',
      3,
      [
        ['running', '10:30'],
        ['scheduled', '10:45'],
        ['scheduled', '10:55'],
      ],
    ],
    [
      'both are over',
      0,
      [
        ['completed', '10:30'],
        ['completed', '10:45'],
      ],
    ],
    // A reader who asked for 30 minutes: many bouts before hers, none overdue.
    [
      'two wait for a time to come',
      0,
      [
        ['scheduled', '10:52'],
        ['scheduled', '10:56'],
      ],
    ],
  ])('%s: %i', (_, late, before) => {
    expect(lateBy(queueOf(...before), 'm9', NOW)).toBe(late);
  });

  it('a bout due at this very minute is not late: bouts of 5 minutes, an alert 10 minutes ahead', () => {
    const queue = queueOf(['running', '10:45'], ['scheduled', '10:50']);
    expect(lateBy(queue, 'm9', NOW)).toBe(0);
    expect(lateBy(queue, 'm9', new Date(NOW.getTime() + 100))).toBe(0);
  });

  it('a bout is overdue 3 minutes after its time, not before', () => {
    expect(lateBy(queueOf(['running', '10:30'], ['scheduled', '10:47:00']), 'm9', NOW)).toBe(2);
    expect(lateBy(queueOf(['running', '10:30'], ['scheduled', '10:47:01']), 'm9', NOW)).toBe(0);
  });

  it('a bout that is not on this piste today is not late', () => {
    expect(lateBy(queueOf(['running', '10:30'], ['scheduled', '10:45']), 'gone', NOW)).toBe(0);
  });
});

describe('a bout the table skipped, or left paused (ruling 1708)', () => {
  it.each<[string, number, Before[]]>([
    [
      'counts while one later bout has started: they may only have changed places',
      2,
      [
        ['scheduled', '10:20'],
        ['running', '10:30'],
      ],
    ],
    [
      'stops counting once two have',
      0,
      [
        ['scheduled', '10:20'],
        ['completed', '10:30'],
        ['running', '10:45'],
      ],
    ],
    [
      'the same when it was left paused',
      0,
      [
        ['paused', '10:10'],
        ['completed', '10:20'],
        ['completed', '10:30'],
        ['running', '10:45'],
      ],
    ],
    // Bob is marked absent in the morning: his later bouts are over, and nobody fought them.
    [
      'a forfeit overtakes nobody',
      2,
      [
        ['scheduled', '10:20'],
        ['scheduled', '10:30'],
        ['completed', '10:35', null],
        ['completed', '10:45', null],
      ],
    ],
  ])('%s', (_, late, before) => {
    expect(lateBy(queueOf(...before), 'm9', NOW)).toBe(late);
  });
});

describe('the order of the piste', () => {
  it('is by time, then by the number of the bout: M2 before M10', () => {
    const ids = inPisteOrder([
      boutRow('m10', '10:30'),
      boutRow('m1', '10:45'),
      boutRow('m2', '10:30'),
    ] as unknown as PisteBout[]).map((bout) => bout.id);
    expect(ids).toEqual(['m2', 'm10', 'm1']);
  });

  it('two bouts planned after hers that have started overtake a skipped one too', () => {
    const queue = inPisteOrder([
      boutRow('m1', '10:20'),
      boutRow('m2', '10:30'),
      HERS,
      boutRow('m10', '11:10', { status: 'completed' }),
      boutRow('m11', '11:20', { status: 'running' }),
    ] as unknown as PisteBout[]);
    expect(lateBy(queue, 'm9', NOW)).toBe(0);
  });

  it('a bout after hers is not before hers', () => {
    const queue = inPisteOrder([
      HERS,
      boutRow('m1', '10:45'),
      boutRow('m2', '11:10'),
    ] as unknown as PisteBout[]);
    expect(boutsBefore(queue, 'm9').map((bout) => bout.id)).toEqual(['m1']);
  });
});

describe('the next bout of a piste (rulings 1701, 1705, 1708)', () => {
  /** The bouts of a piste, in order: `m1`, `m2`, … What is asked, and what comes out. */
  const next = (time: string, ...bouts: Before[]) => {
    const queue = inPisteOrder(
      bouts.map(([status, start, startedAt, endedAt], index) =>
        boutRow(`m${index + 1}`, start, {
          status,
          ...(endedAt ? { ended_at: at(endedAt) } : {}),
          ...(startedAt === null ? { started_at: null } : {}),
        }),
      ) as unknown as QueueBout[],
    );
    const found = nextUp(queue, new Date(at(time)), 'Europe/Paris');
    return found && [found.bout.id, found.held ? 'held' : 'told'];
  };

  it.each<[string, string, Before[], [string, string] | null]>([
    [
      'the one after the bout in play',
      '10:31',
      [
        ['running', '10:30'],
        ['scheduled', '10:40'],
      ],
      ['m2', 'told'],
    ],
    [
      'nobody waits',
      '10:31',
      [
        ['completed', '10:30'],
        ['running', '10:40'],
      ],
      null,
    ],
    ['the piste has no bout', '10:31', [], null],
    // Bob is marked absent at 08:00 and forfeits: it is not the day of the piste yet.
    [
      'a forfeit before the day',
      '08:00',
      [
        ['completed', '09:00', null],
        ['scheduled', '09:08'],
      ],
      null,
    ],
    [
      'the same, close to the first time',
      '08:35',
      [
        ['completed', '09:00', null],
        ['scheduled', '09:08'],
      ],
      null,
    ],
    // A piste run on paper: nobody presses Start, the results are typed.
    [
      'a result by hand, once the day has begun',
      '09:01',
      [
        ['completed', '09:00', null],
        ['scheduled', '09:08'],
      ],
      ['m2', 'told'],
    ],
    [
      'an early piste, 45 minutes ahead',
      '10:00',
      [
        ['running', '10:15'],
        ['scheduled', '10:45'],
      ],
      ['m2', 'told'],
    ],
    [
      'an early piste between two bouts, far ahead',
      '10:00',
      [
        ['completed', '10:15'],
        ['scheduled', '10:45'],
      ],
      ['m2', 'held'],
    ],
    [
      '30 minutes between two bouts is no break',
      '11:57',
      [
        ['running', '11:56'],
        ['scheduled', '12:26'],
      ],
      ['m2', 'told'],
    ],
    [
      '31 minutes is one',
      '11:57',
      [
        ['running', '11:56'],
        ['scheduled', '12:27'],
      ],
      ['m2', 'held'],
    ],
    [
      'a break after a bout that is over too',
      '13:59',
      [
        ['completed', '11:56'],
        ['scheduled', '14:00'],
      ],
      ['m2', 'held'],
    ],
    // At 12:30 a Fighter goes out: the bout of 14:00 is over, and the one of 14:08 is far.
    [
      'a forfeit over lunch',
      '12:30',
      [
        ['completed', '11:56'],
        ['completed', '14:00', null],
        ['scheduled', '14:08'],
      ],
      ['m3', 'held'],
    ],
    [
      'a skipped bout is still next after one later Start',
      '10:41',
      [
        ['scheduled', '10:30'],
        ['running', '10:40'],
        ['scheduled', '10:50'],
      ],
      ['m1', 'told'],
    ],
    [
      'and no more after two',
      '10:51',
      [
        ['scheduled', '10:30'],
        ['completed', '10:40'],
        ['running', '10:50'],
        ['scheduled', '11:00'],
      ],
      ['m4', 'told'],
    ],
    // Paused at 09:00 and never ended, with a day fought since: nobody is on the piste.
    [
      'a bout left paused is not in play for ever',
      '10:00',
      [
        ['paused', '09:00'],
        ['completed', '09:10'],
        ['completed', '09:20'],
        ['scheduled', '09:45'],
        ['scheduled', '10:40'],
      ],
      ['m4', 'told'],
    ],
    // Past midnight (24:20 is 00:20), on the piste of the evening.
    [
      'the final has just ended, 40 minutes late',
      '24:20',
      [
        ['scheduled', '23:40'],
        ['completed', '24:15'],
      ],
      ['m1', 'told'],
    ],
    [
      'nobody has fought for an hour, and the one that waits is due about now',
      '24:20',
      [
        ['completed', '23:20'],
        ['scheduled', '23:50'],
      ],
      ['m2', 'told'],
    ],
    [
      'nobody has fought for an hour, and the one that waits was due before that',
      '24:20',
      [
        ['completed', '23:20'],
        ['scheduled', '23:40'],
      ],
      null,
    ],
    [
      'nobody is called when a result is typed in the night',
      '24:20',
      [
        ['scheduled', '23:40'],
        ['completed', '24:15', null],
      ],
      null,
    ],
    [
      'a bout of 50 minutes has just ended',
      '24:20',
      [
        ['scheduled', '23:20'],
        ['completed', '23:25', undefined, '24:15'],
      ],
      ['m1', 'told'],
    ],
    [
      'one started an hour and a half ago was forgotten: its end is no sign of life',
      '24:20',
      [
        ['completed', '22:50', undefined, '24:15'],
        ['scheduled', '23:20'],
      ],
      null,
    ],
    [
      'the same bouts, twenty minutes before midnight',
      '23:59',
      [
        ['completed', '23:00'],
        ['scheduled', '23:20'],
      ],
      ['m2', 'told'],
    ],
  ])('%s', (_, time, bouts, answer) => {
    expect(next(time, ...bouts)).toEqual(answer);
  });

  it('a bout left paused does not make the piste busy: the next one is far, so it is held', () => {
    const left: Before[] = [
      ['paused', '09:00'],
      ['completed', '09:10'],
      ['completed', '10:15'],
    ];
    expect(next('10:00', ...left, ['scheduled', '10:45'])).toEqual(['m4', 'held']);
  });
});
