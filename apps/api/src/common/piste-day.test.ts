import { describe, expect, it } from 'vitest';
import { isPastMidnight, pisteDayAt, pisteDayWindow } from './piste-day';

/** An evening ends at 06:00 on the Event's clock (ruling 154), whatever the clocks do that night. */
const hours = ({ start, end }: { start: string; end: string }) =>
  (Date.parse(end) - Date.parse(start)) / 3_600_000;

describe('the day of a piste', () => {
  it.each([
    // 23:50, 00:05, 05:59 and 06:00 in New York (UTC-4), in the evening of 6 June.
    ['America/New_York', '2026-06-07T03:50:00Z', '2026-06-06', false],
    ['America/New_York', '2026-06-07T04:05:00Z', '2026-06-06', true],
    ['America/New_York', '2026-06-07T09:59:00Z', '2026-06-06', true],
    ['America/New_York', '2026-06-07T10:00:00Z', '2026-06-07', false],
    // 02:30 in Paris comes twice on 25 October.
    ['Europe/Paris', '2026-10-25T00:30:00Z', '2026-10-24', true],
    ['Europe/Paris', '2026-10-25T01:30:00Z', '2026-10-24', true],
    ['Europe/Paris', '2026-10-25T05:00:00Z', '2026-10-25', false],
  ])('in %s at %s is %s', (zone, iso, day, night) => {
    expect(pisteDayAt(iso, zone)).toBe(day);
    expect(isPastMidnight(iso, zone)).toBe(night);
  });

  it.each([
    ['America/New_York', '2026-06-06', '2026-06-06T10:00:00.000Z', 24],
    ['Europe/Paris', '2026-10-24', '2026-10-24T04:00:00.000Z', 25],
    ['Europe/Paris', '2026-03-28', '2026-03-28T05:00:00.000Z', 23],
  ])('in %s, %s starts at %s and lasts %i hours', (zone, day, start, length) => {
    const window = pisteDayWindow(day, zone);
    expect(window.start).toBe(start);
    expect(hours(window)).toBe(length);
    // Its two edges are the ones \`pisteDayAt\` reads.
    const lastMinute = new Date(Date.parse(window.end) - 60_000).toISOString();
    expect([window.start, lastMinute].map((iso) => pisteDayAt(iso, zone))).toEqual([day, day]);
    expect(pisteDayAt(window.end, zone)).not.toBe(day);
  });

  it('an instant that does not read throws: it is no day', () => {
    expect(() => pisteDayAt('soon', 'Europe/Paris')).toThrow('no day at soon');
  });
});
