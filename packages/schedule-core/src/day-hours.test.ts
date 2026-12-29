import { describe, expect, it } from 'vitest';
import { calendarHours, hoursOfDay, hoursToHold, minutesOutside } from './day-hours';

const SHEET = {
  dayStartTime: '08:00',
  dayEndTime: '19:00',
  dayHours: [{ dayIndex: 0, start: '18:00', end: '23:59' }],
};
const at = (hhmm: string, minutes: number) => {
  const [h, m] = hhmm.split(':').map(Number);
  const startMin = h! * 60 + m!;
  return { startMin, endMin: startMin + minutes };
};
const SATURDAY = hoursOfDay(SHEET, 1);
const FRIDAY = hoursOfDay(SHEET, 0);

describe('the hours of a day', () => {
  it('are its own, else those of the Event', () => {
    expect(FRIDAY).toEqual({ start: '18:00', end: '23:59' });
    expect(SATURDAY).toEqual({ start: '08:00', end: '19:00' });
    // Sunday closes early, and opens with the Event.
    const sunday = { ...SHEET, dayHours: [{ dayIndex: 2, end: '16:00' }] };
    expect(hoursOfDay(sunday, 2)).toEqual({ start: '08:00', end: '16:00' });
  });

  it.each([
    ['08:00', 5, 0],
    ['18:52', 8, 0],
    ['18:53', 8, 1],
    ['19:00', 5, 5],
    ['07:55', 10, 5],
    ['07:00', 780, 120],
    ['23:50', 20, 310],
  ])('something at %s for %i min is outside for %i min', (start, minutes, outside) => {
    expect(minutesOutside(at(start, minutes), SATURDAY)).toBe(outside);
  });

  it('are what a calendar draws, from a whole hour, and 08:00 to 20:00 until they are read', () => {
    const late = { ...SHEET, dayHours: [{ dayIndex: 0, start: '09:30' }] };
    expect(calendarHours(late, 0)).toEqual({ start: '09:30', end: '19:00', firstHour: 9 });
    expect(calendarHours(null, 0)).toEqual({ start: '08:00', end: '20:00', firstHour: 8 });
  });

  it('a day open to midnight holds what starts on it and ends the next day', () => {
    expect(minutesOutside(at('23:00', 90), FRIDAY)).toBe(0);
    expect(minutesOutside(at('17:50', 20), FRIDAY)).toBe(10);
  });
});

describe('the hours that would hold it', () => {
  it.each([
    ['19:10', 8, { start: '08:00', end: '20:00' }],
    ['18:58', 62, { start: '08:00', end: '20:00' }],
    ['07:30', 30, { start: '07:00', end: '19:00' }],
    ['23:30', 60, { start: '08:00', end: '23:59' }],
    ['23:00', 180, { start: '08:00', end: '23:59' }],
    ['10:00', 5, { start: '08:00', end: '19:00' }],
  ])('something at %s for %i min: whole hours', (start, minutes, hours) => {
    const span = at(start, minutes);
    expect(hoursToHold(span, SATURDAY)).toEqual(hours);
    // One press is enough, always.
    expect(minutesOutside(span, hours)).toBe(0);
  });
});
