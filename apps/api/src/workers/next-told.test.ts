/**
 * Is Alice told "You are next"? Her bout is planned at 11:00 on Piste 2 (rulings 1702, 1705 to 1707). What
 * she was told before decides.
 */
import { describe, expect, it } from 'vitest';
import { at } from './alert-at-piste.fixtures';
import { type HeldNext, type HeldPlanned, nextStands, tellsNext } from './next-told';

describe('a "You are next" that was sent (ruling 1707)', () => {
  const told = (startsAt: string, sentAt: string, returnvalue: unknown = 'sent'): HeldNext => ({
    returnvalue,
    finishedOn: Date.parse(at(sentAt)),
    data: { toldNext: { liceId: 'piste-2', startsAt: at(startsAt) } },
  });
  const now = (startsAt: string, liceId = 'piste-2') => ({ liceId, startsAt: at(startsAt) });

  it.each<[string, HeldNext, ReturnType<typeof now>, boolean]>([
    ['holds for the bout as it was', told('11:00', '10:55'), now('11:00'), true],
    ['holds on an early piste', told('11:00', '10:20'), now('11:00'), true],
    ['holds when the plan slips a little', told('11:00', '10:20'), now('11:10'), true],
    ['holds for a move of 30 minutes', told('11:00', '10:20'), now('11:30'), true],
    ['is over past 30 minutes', told('11:00', '10:20'), now('11:31'), false],
    // The piste ran late, she was told at 11:38, and the organiser then moves the plan to match.
    ['holds when a late plan is moved to match', told('11:00', '11:38'), now('11:40'), true],
    ['is over when her bout goes to the afternoon', told('11:00', '10:05'), now('15:00'), false],
    ['is over on another piste', told('11:00', '10:55'), now('11:00', 'piste-4'), false],
    ['one that was dropped told nobody', told('11:00', '10:55', 'dropped'), now('11:00'), false],
    ['one that failed told nobody', told('11:00', '10:55', null), now('11:00'), false],
  ])('%s', (_, held, bout, stands) => {
    expect(nextStands(held, bout)).toBe(stands);
  });

  it('nothing held, or no word of what it told: it does not hold', () => {
    expect(nextStands(null, now('11:00'))).toBe(false);
    expect(nextStands({ returnvalue: 'sent', finishedOn: 1, data: {} }, now('11:00'))).toBe(false);
  });
});

describe('what the planned alert said decides', () => {
  const planned = (
    told: string | undefined,
    rangAt = '10:50',
    startsAt = '11:00',
    returnvalue: unknown = 'sent',
  ): HeldPlanned => ({
    returnvalue,
    finishedOn: Date.parse(at(rangAt)),
    data: { startsAt: at(startsAt), ...(told ? { told } : {}) },
  });
  const asked = (time: string, held = false, startsAt = '11:00') => ({
    held,
    startsAt: at(startsAt),
    now: new Date(at(time)),
  });

  it.each<[string, HeldPlanned | null, ReturnType<typeof asked>, boolean]>([
    ['nothing yet, on an early piste: told', null, asked('10:20'), true],
    ['nothing yet, after a break: not told (1705)', null, asked('10:20', true), false],
    ['her piste is late: told', planned('late'), asked('10:55'), true],
    [
      'her piste is late, after a break: the promise is kept (1706)',
      planned('late'),
      asked('10:55', true),
      true,
    ],
    ['starts soon, and the plan holds: not told', planned(undefined), asked('10:58'), false],
    ['starts soon, 3 minutes past her time: not told', planned(undefined), asked('11:03'), false],
    [
      'starts soon, and the piste runs late since: told',
      planned(undefined),
      asked('11:03:01'),
      true,
    ],
    ['starts soon, after a break: not told', planned(undefined), asked('11:10', true), false],
    // Her time was gone when the alert was set: it rang at once, and the message was on its way.
    [
      'starts soon, rung a moment ago: not told',
      planned(undefined, '11:09:30'),
      asked('11:10'),
      false,
    ],
    ['starts soon, rung a minute ago: told', planned(undefined, '11:09'), asked('11:10'), true],
    // Late for 11:00 says nothing of a bout that is now at 15:00, after a break.
    ['late, for another start: no promise', planned('late'), asked('11:20', true, '15:00'), false],
    [
      'starts soon, for another start: told',
      planned(undefined),
      asked('10:58', false, '11:10'),
      true,
    ],
    // Her bout was over when its minute came (a forfeit since taken back): nobody was rung.
    [
      'an alert that rang for nobody, after a break: told',
      planned(undefined, '10:50', '11:00', 'dropped'),
      asked('10:55', true),
      true,
    ],
    [
      'the same when no phone could be reached',
      planned(undefined, '10:50', '11:00', null),
      asked('10:55', true),
      true,
    ],
    [
      'one that rang for nobody, for another start: not told',
      planned(undefined, '10:50', '11:00', 'dropped'),
      asked('11:20', true, '15:00'),
      false,
    ],
    // "You are next" told her in its place, and she was moved to another piste since.
    ['told by the piste: told again', planned('next'), asked('10:55'), true],
    ['told by the piste, after a break: not told', planned('next'), asked('10:55', true), false],
  ])('%s', (_, held, at_, tells) => {
    expect(tellsNext(held, at_)).toBe(tells);
  });

  it('compares the starts as instants: the database and the queue write them their own way', () => {
    const held = {
      ...planned('late'),
      data: { startsAt: '2026-05-02T09:00:00+00:00', told: 'late' },
    };
    expect(tellsNext(held, asked('10:55', true))).toBe(true);
  });
});
