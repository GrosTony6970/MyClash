import { describe, expect, it } from 'vitest';
import { formatDateRange } from './format-date-range';

const label = (start: string, end: string, month?: 'long', locale: 'en' | 'fr' = 'en') =>
  formatDateRange({ start_date: start, end_date: end }, locale, month);

describe('the dates of an Event', () => {
  it.each([
    ['one day', '2027-03-05', '2027-03-05', '5 March 2027'],
    ['two days', '2027-03-05', '2027-03-06', '5–6 March 2027'],
    ["over a month's end", '2027-02-28', '2027-03-01', '28 February – 1 March 2027'],
    ['over a year', '2026-12-31', '2027-01-01', '31 December 2026 – 1 January 2027'],
  ])('%s', (_what, start, end, said) => {
    expect(label(start, end, 'long')).toBe(said);
  });

  it('writes the month short on a card, and in French', () => {
    expect(label('2027-03-05', '2027-03-06')).toBe('5–6 Mar 2027');
    expect(label('2027-03-05', '2027-03-05', 'long', 'fr')).toBe('5 mars 2027');
  });

  it('is nothing when a date is missing', () => {
    expect(label('', '2027-03-06')).toBeNull();
  });
});
