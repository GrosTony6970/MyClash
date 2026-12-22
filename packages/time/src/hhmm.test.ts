import { describe, expect, it } from 'vitest';
import { hhmmToMinutes } from './index';

describe('hhmmToMinutes', () => {
  it.each([
    ['00:00', 0],
    ['09:05', 545],
    ['23:59', 1439],
    // A Postgres `time` column answers its seconds too.
    ['14:30:00', 870],
    // A bar that runs to the end of the day.
    ['24:00', 1440],
  ])('%s is %i minutes', (text, minutes) => {
    expect(hhmmToMinutes(text)).toBe(minutes);
  });

  it('checks nothing: a word is NaN, an empty text is midnight', () => {
    expect(hhmmToMinutes('soon')).toBeNaN();
    expect(hhmmToMinutes('')).toBe(0);
  });
});
