/**
 * Is the piste late for Alice? Her bout is planned at 11:00 on Piste 2, and it is 10:50 (rulings 1701, 1702,
 * 1708).
 */
import { describe, expect, it } from 'vitest';
import { at, boutRow } from './alert-at-piste.fixtures';
import { boutsBefore, inPisteOrder, lateBy, type PisteBout } from './piste-queue';

const HERS = boutRow('m9', '11:00');
type Before = [status: string, time: string, startedAt?: string | null];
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
