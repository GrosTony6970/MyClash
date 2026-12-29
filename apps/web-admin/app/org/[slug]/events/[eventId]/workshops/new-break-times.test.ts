import { describe, expect, it } from 'vitest';
import { newBreakTimes } from './new-break-times';

describe('newBreakTimes', () => {
  it.each([
    ['08:00', '19:00', '12:00', '13:00'],
    ['18:00', '22:00', '18:00', '19:00'],
    ['09:00', '12:30', '09:00', '10:00'],
    ['18:30', '19:00', '18:30', '19:00'],
  ])('on a day from %s to %s is %s to %s', (start, end, startTime, endTime) => {
    expect(newBreakTimes({ start, end })).toEqual({ startTime, endTime });
  });
});
