/**
 * Is a referee duty's "starting soon" set? (operator ruling 221)
 *
 * Paul referees Pool 3, which starts at 10:00. An alert that rang does not ring again for the same
 * start; a start that moved rings at the new time; a start that has passed rings for nobody. Under way,
 * the duty rings before its next bout only when it holds a bout the alert that rang did not know, or when
 * its bouts moved by 15 minutes or more since (ruling 1073). The memory is the alert that fired, kept in
 * the queue with the start and the bouts it was set for.
 */
import { describe, expect, it } from 'vitest';
import type { BoutStarts } from '../modules/schedule/duty-moves';
import type { DutyStart } from '../modules/schedule/duty-starts';
import {
  ALERT_DROPPED,
  ALERT_SENT,
  type DutyAlertAt,
  dutyAlertStep,
  hasFired,
  ringOf,
  type HeldAlert,
} from './duty-alert-rings';

const at = (hhmm: string) => `2026-05-02T${hhmm}:00.000Z`;
/** The rule with no message, at a lead of one minute: at 09:55, the minute of 10:00 has not come. */
const step = (
  duty: DutyStart,
  now: Date,
  held: HeldAlert | null | undefined,
  with_: DutyAlertAt = { leadMinutes: 1 },
) => dutyAlertStep(duty, now, held, with_);
const START = at('10:00');
const NOW = new Date(at('09:55'));

const waiting = (startsAt = START): HeldAlert => ({ data: { startsAt } });
const fired = (
  returnvalue: unknown,
  startsAt: string | null = START,
  boutStarts?: BoutStarts,
): HeldAlert => ({
  finishedOn: 1,
  returnvalue,
  data: { startsAt, ...(boutStarts && { boutStarts }) },
});
/** Some bouts, all of them placed at `start`. */
const allAt = (start: string | null, ...ids: string[]) =>
  Object.fromEntries(ids.map((id) => [id, start]));
/** Bouts 1 to 3, those that wait at `next`; under way, the first of them is over. */
const pool = (next: string | null, underWay = false, ids = ['b1', 'b2', 'b3']) => ({
  next,
  underWay,
  begun: underWay,
  boutStarts: allAt(next, ...ids),
  waiting: underWay ? ids.slice(1) : ids,
});
const DUTY = pool(START);

describe('an alert that rang does not ring again for the same start', () => {
  it('keeps the record of an alert that was sent', () => {
    expect(step(DUTY, NOW, fired(ALERT_SENT))).toBe('keep');
  });

  it('reads the start as an instant, however it is written', () => {
    expect(step(DUTY, NOW, fired(ALERT_SENT, '2026-05-02T12:00:00+02:00'))).toBe('keep');
  });
});

describe('an alert is set when nobody was told of this start', () => {
  it.each<[string, HeldAlert | null | undefined]>([
    ['nothing is held: it was never set', null],
    ['nothing is held, as the queue says it', undefined],
    ['it still waits: it moves with the duty', waiting(at('14:00'))],
    ['it was dropped at its minute: a draft, or an unlocked board', fired(ALERT_DROPPED)],
    ['it failed at its minute: no phone was reached (ruling 237)', fired(null)],
    ['it rang for another start: the duty moved', fired(ALERT_SENT, at('09:58'))],
    ['it failed for another start', fired(null, at('09:58'))],
    ['it fired with no start in its data: no memory', fired(ALERT_SENT, null)],
    // Its bouts are known, but none has started: nobody is at work yet, and the start moved.
    [
      'it rang for its bouts at another start',
      fired(ALERT_SENT, at('09:58'), allAt(START, 'b1', 'b2', 'b3')),
    ],
  ])('when %s', (_, held) => {
    expect(step(DUTY, NOW, held)).toBe('set');
  });
});

/** Bout 1 is over, and bout 2 is at 10:00. */
describe('a duty under way', () => {
  const rang = (...ids: string[]) => fired(ALERT_SENT, at('09:30'), allAt(START, ...ids));

  it('is quiet for whoever was called and is at work, with fewer bouts too', () => {
    expect(step(pool(START, true), NOW, rang('b3', 'b2', 'b1'))).toBe('keep');
    expect(step(pool(START, true, ['b1', 'b3']), NOW, rang('b1', 'b2', 'b3'))).toBe('keep');
  });

  it.each<[string, HeldAlert | null]>([
    ['nobody was told of it', null],
    ['it holds a bout the alert did not know', rang('b1', 'b2')],
    ['the alert says no bout', fired(ALERT_SENT, at('09:30'))],
    [
      'the alert that knew them was dropped',
      fired(ALERT_DROPPED, at('09:30'), allAt(START, 'b1', 'b2', 'b3')),
    ],
    ['the alert still waits for a bout of before', waiting(at('09:58'))],
  ])('rings before its next bout when %s', (_, held) => {
    expect(step(pool(START, true), NOW, held)).toBe('set');
  });

  it('rings once for what is new: the same bout is not said twice', () => {
    expect(step(pool(START, true), NOW, fired(ALERT_SENT, START, allAt(START, 'b1')))).toBe('keep');
  });

  it('is quiet when a bout ended: the next one is later, and it did not move', () => {
    const plan = { b1: at('09:30'), b2: at('09:50'), b3: at('10:40') };
    const duty = {
      next: at('10:40'),
      underWay: true,
      begun: true,
      boutStarts: plan,
      waiting: ['b3'],
    };
    expect(step(duty, NOW, fired(ALERT_SENT, at('09:30'), plan))).toBe('keep');
  });

  it.each<[string, string, string]>([
    ['by 14 minutes later', '10:54', 'keep'],
    ['by 14 minutes earlier', '10:26', 'keep'],
    ['by 15 minutes later', '10:55', 'set'],
    ['by 15 minutes earlier', '10:25', 'set'],
    ['by hours', '15:00', 'set'],
  ])('when the bouts left moved %s, to %s: %s (ruling 1073)', (_, next, answer) => {
    const was = { b1: at('09:30'), b2: at('10:40'), b3: at('10:40') };
    expect(step(pool(at(next), true), NOW, fired(ALERT_SENT, at('09:30'), was))).toBe(answer);
  });

  it('loses the alert that waits when no bout is left to ring for', () => {
    expect(step(pool(null, true), NOW, waiting())).toBe('remove');
  });
});

describe('the duty of several rows', () => {
  const startOf = new Map([
    ['r-1', pool(at('10:40'), false, ['b3'])],
    [
      'r-2',
      { next: null, underWay: true, begun: true, boutStarts: { b1: at('10:00') }, waiting: [] },
    ],
    ['r-3', pool(at('10:20'), false, ['b2'])],
    ['r-0', pool(null, false, ['unplaced'])],
  ]);
  const rows = (...ids: string[]) => ids.map((id) => ({ id }));

  it('rings before the earliest bout that waits, and knows every bout', () => {
    expect(ringOf(rows('r-0', 'r-1', 'r-2', 'r-3'), startOf)).toEqual({
      row: { id: 'r-3' },
      next: at('10:20'),
      underWay: true,
      begun: true,
      boutStarts: { unplaced: null, b1: at('10:00'), b2: at('10:20'), b3: at('10:40') },
      waiting: ['unplaced', 'b3', 'b2'],
    });
  });

  it('rings for nothing when nothing waits, and is nothing with no row', () => {
    expect(ringOf(rows('r-2', 'r-0'), startOf)).toMatchObject({ next: null, underWay: true });
    expect(ringOf([], startOf)).toBeNull();
  });
});

describe('a start that has passed rings for nobody', () => {
  it.each<[string, HeldAlert | null]>([
    ['nothing is held', null],
    ['an alert still waits', waiting()],
    ['an alert rang for it', fired(ALERT_SENT)],
  ])('an hour after its start, when %s', (_, held) => {
    expect(step(DUTY, new Date(at('11:00')), held)).toBe('remove');
  });

  it('nor at the second it starts', () => {
    expect(step(DUTY, new Date(START), null)).toBe('remove');
  });

  it('is still set a second before', () => {
    expect(step(DUTY, new Date('2026-05-02T09:59:59.000Z'), null)).toBe('set');
  });
});

/** One ring, not two (controller ruling K2): the lead is ten minutes, so the minute of 10:00 is 09:50. */
describe('a minute that has passed', () => {
  const TEN = { leadMinutes: 10 };
  const was = { b1: at('09:30'), b2: at('09:39'), b3: at('09:51') };

  // The message that it moved takes its place only when it reached the referee: that is the worker's to
  // say (`inPlaceOfTheReminder`), not the rule's (review m1, m2).
  it('rings at once, under way or not: nothing here knows whether a message reaches the referee', () => {
    expect(step(pool(START, true), NOW, fired(ALERT_SENT, at('09:30'), was), TEN)).toBe('set');
    expect(step(pool(START, true), NOW, waiting(at('10:40')), TEN)).toBe('set');
    expect(step(pool(START, true), NOW, null, TEN)).toBe('set');
    expect(step(DUTY, NOW, null, TEN)).toBe('set');
  });
});

/** The referee's own message that his duty moved, sent at `hhmm`, about the start it told. */
const message = (
  hhmm: string,
  startsAt: string | null,
  to: BoutStarts = allAt(startsAt, 'b1'),
) => ({
  finishedOn: Date.parse(at(hhmm)),
  returnvalue: ALERT_SENT,
  data: { startsAt, dutyMove: { to } },
});
const rangAt = (hhmm: string, startsAt: string, boutStarts?: BoutStarts): HeldAlert => ({
  ...fired(ALERT_SENT, startsAt, boutStarts),
  finishedOn: Date.parse(at(hhmm)),
});

describe('a message sent in the place of the alert', () => {
  const TEN = (sent: ReturnType<typeof message>) => ({ leadMinutes: 10, message: sent });

  it('is what the reader was told when it went at the alert’s minute: nothing rings again', () => {
    // Zoé's Pool is moved at 09:52 from 11:00 to 10:00: the message went, the alert was removed.
    expect(step(DUTY, NOW, null, TEN(message('09:52', START)))).toBe('keep');
  });

  it('is not, when it went before the alert’s minute: Paul, told at 08:10, is called at 09:50', () => {
    expect(step(DUTY, NOW, null, TEN(message('08:10', START)))).toBe('set');
  });

  it('is not, when the alert rang since', () => {
    const rang = rangAt('09:53', at('09:58'));
    expect(step(DUTY, NOW, rang, TEN(message('09:52', START)))).toBe('set');
  });

  it('is not, when it was dropped, or when an alert still waits: that one follows the new time', () => {
    const dropped = { ...message('09:52', START), returnvalue: ALERT_DROPPED };
    expect(step(DUTY, NOW, null, TEN(dropped))).toBe('set');
    expect(step(DUTY, NOW, waiting(at('11:00')), TEN(message('09:52', START)))).toBe('set');
  });

  it('keeps a referee at work quiet for the bouts it told of', () => {
    // Paul's alert rang at 09:20 for bouts placed earlier; at 09:52 the message told him bout 2 is at 10:00.
    // Bout 2 has begun: bout 3 is next, where the message said.
    const told = { b2: START, b3: at('10:12') };
    const rang = rangAt('09:20', at('09:30'), {
      b1: at('09:30'),
      b2: at('09:39'),
      b3: at('09:51'),
    });
    const duty = {
      next: at('10:12'),
      underWay: true,
      begun: true,
      boutStarts: told,
      waiting: ['b3'],
    };
    expect(step(duty, NOW, rang, TEN(message('09:52', START, { b1: at('09:30'), ...told })))).toBe(
      'keep',
    );
  });
});

describe('a job that fired, and one that still waits', () => {
  it('has fired once the queue stamped its end', () => {
    expect(hasFired(fired(ALERT_SENT))).toBe(true);
    expect(hasFired(fired(null))).toBe(true);
  });

  it('still waits before that, and nothing held has not fired', () => {
    expect(hasFired(waiting())).toBe(false);
    expect(hasFired(null)).toBe(false);
  });
});
