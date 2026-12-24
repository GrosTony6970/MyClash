/**
 * Did the bouts a referee still waits for move by 15 minutes or more? (operator ruling 1073)
 *
 * Paul referees Pool 3: bout 5 is over, and bouts 6, 7 and 8 were planned at 11:30, 11:38 and 11:46.
 */
import { describe, expect, it } from 'vitest';
import { dutyMoved, type BoutStarts } from './duty-moves';

const at = (hhmm: string) => `2026-05-02T${hhmm}:00.000Z`;
const BEFORE: BoutStarts = { b5: at('10:50'), b6: at('11:30'), b7: at('11:38'), b8: at('11:46') };

const moved = (
  now: BoutStarts,
  { before = BEFORE, waiting = Object.keys(now).filter((id) => id !== 'b5') } = {},
) =>
  dutyMoved(before, { next: null, underWay: true, begun: true, boutStarts: { ...now }, waiting });

describe('the bouts a referee waits for', () => {
  it.each<[string, BoutStarts, boolean]>([
    ['stay', BEFORE, false],
    ['are 14 minutes later', { ...BEFORE, b6: null, b7: at('11:44'), b8: at('11:52') }, false],
    ['are 15 minutes later', { b6: at('11:45'), b7: at('11:53'), b8: at('12:01') }, true],
    ['are 15 minutes earlier', { b6: at('11:15'), b7: at('11:23'), b8: at('11:31') }, true],
    [
      'change places: the next one is still at 11:30',
      { ...BEFORE, b6: at('11:46'), b8: at('11:30') },
      false,
    ],
    ['begin with one put before the others', { ...BEFORE, b8: at('11:10') }, true],
    ['lose their time', { b6: null, b7: null, b8: null }, true],
  ])('%s', (_, now, answer) => {
    expect(moved(now)).toBe(answer);
  });

  it('did not move because one was fought: only those left are compared', () => {
    expect(moved(BEFORE, { waiting: ['b8'] })).toBe(false);
  });

  it('moved when they get the time they had not', () => {
    const none = { b6: null, b7: null, b8: null };
    expect(moved(BEFORE, { before: none })).toBe(true);
    expect(moved(none, { before: none })).toBe(false);
  });

  it('says nothing of a bout given since: nobody knows where it was', () => {
    expect(moved({ ...BEFORE, b1: at('09:00') })).toBe(false);
    expect(moved({ b1: at('09:00') })).toBe(false);
  });

  it('are compared as instants, however they are written, and over a change of the clocks', () => {
    const sameInstant = { b6: '2026-05-02T13:30:00+02:00' };
    expect(moved(sameInstant, { before: { b6: at('11:30') } })).toBe(false);
    // New York, 1 November 2026: 01:50 summer time, and 01:00 winter time ten minutes later.
    const before = { b6: '2026-11-01T01:50:00-04:00' };
    expect(moved({ b6: '2026-11-01T01:00:00-05:00' }, { before })).toBe(false);
    expect(moved({ b6: '2026-11-01T01:50:00-05:00' }, { before })).toBe(true);
  });
});
