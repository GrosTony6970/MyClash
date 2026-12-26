import { describe, expect, it } from 'vitest';
import { dayToShow } from './day-to-show';

const SATURDAY = '2027-05-01';
const SUNDAY = '2027-05-02';
const on = (activeDay: string) => ({
  days: [SATURDAY, SUNDAY],
  activeDay,
  dayOf: (instant: string) => instant.slice(0, 10),
});
const starts = (...days: string[]) => ({ dayIndexes: [], starts: days.map((day) => `${day}T10`) });

describe('dayToShow', () => {
  it('goes to the day of the change', () => {
    expect(dayToShow(starts(SUNDAY), on(SATURDAY))).toBe(SUNDAY);
    expect(dayToShow({ dayIndexes: [1], starts: [] }, on(SATURDAY))).toBe(SUNDAY);
  });

  it('stays on a day that the change is on too', () => {
    expect(dayToShow(starts(SATURDAY, SUNDAY), on(SUNDAY))).toBeNull();
    expect(dayToShow({ dayIndexes: [0, 1], starts: [] }, on(SUNDAY))).toBeNull();
  });

  it('stays when the change is on no day of the Event', () => {
    expect(dayToShow(starts('2027-05-09'), on(SATURDAY))).toBeNull();
    expect(dayToShow({ dayIndexes: [7], starts: [] }, on(SATURDAY))).toBeNull();
  });
});
