import { describe, expect, it } from 'vitest';
import { readBreakWindow } from './break-window';

describe('readBreakWindow', () => {
  it('gives the times as the server takes them, a short hour too', () => {
    expect(readBreakWindow('9:30', ' 10:00 ')).toEqual({
      kind: 'ok',
      startHHMM: '09:30',
      endHHMM: '10:00',
    });
  });

  it('lets a bar end at midnight, typed either way', () => {
    const toMidnight = { kind: 'ok', startHHMM: '23:00', endHHMM: '24:00' };
    expect(readBreakWindow('23:00', '24:00')).toEqual(toMidnight);
    expect(readBreakWindow('23:00', '00:00')).toEqual(toMidnight);
  });

  it('refuses an end that is not after the start', () => {
    // Lunch is 12:00 to 13:00, and only the start was moved.
    expect(readBreakWindow('14:00', '13:00').kind).toBe('ends-too-early');
    expect(readBreakWindow('13:00', '13:00').kind).toBe('ends-too-early');
  });

  it.each([
    ['', '13:00'],
    ['12:00', ''],
    [':30', '13:30'],
    ['12:30', ':45'],
    ['12h00', '13:00'],
    ['99:99', '99:99'],
    ['24:00', '24:00'],
    ['12:60', '13:00'],
  ])('says it cannot read %j to %j', (start, end) => {
    expect(readBreakWindow(start, end).kind).toBe('unreadable');
  });
});
