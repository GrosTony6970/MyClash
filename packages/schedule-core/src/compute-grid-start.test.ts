import { describe, expect, it } from 'vitest';
import { computeGridStartHour, deriveStartHour } from './compute-grid-start';
import { DEFAULT_GRID_START_HOUR } from './schedule-grid-geometry';

const h = (hour: number, minute = 0) => hour * 60 + minute;

describe('computeGridStartHour', () => {
  it('keeps the default for an empty day', () => {
    expect(computeGridStartHour([])).toBe(DEFAULT_GRID_START_HOUR);
  });

  it('keeps the default when nothing starts before it', () => {
    expect(computeGridStartHour([h(9), h(13), h(18, 30)])).toBe(DEFAULT_GRID_START_HOUR);
  });

  /**
   * The regression. A 07:30 gear-check block was clamped to slot 0 by both
   * converters, so it RENDERED at 08:00 — and dragging anything near it wrote
   * that wrong time back. Nothing floors such a block on the way in: the
   * planner's day-start field accepts any HH:MM.
   */
  it('moves the origin back for an early block', () => {
    expect(computeGridStartHour([h(7, 30), h(9)])).toBe(7);
  });

  it('rounds down to a whole hour, so the hourly ruler stays on the hour', () => {
    expect(computeGridStartHour([h(6, 45)])).toBe(6);
  });

  it('takes the earliest of several', () => {
    expect(computeGridStartHour([h(9), h(6, 15), h(7)])).toBe(6);
  });

  it('never goes below midnight', () => {
    expect(computeGridStartHour([h(0, 10)])).toBe(0);
  });

  it('ignores values that are not finite', () => {
    expect(computeGridStartHour([Number.NaN, h(7)])).toBe(7);
  });
});

const TZ = 'Europe/Paris';

describe('deriveStartHour', () => {
  it('falls back to the board default with no content', () => {
    expect(deriveStartHour([], [], TZ)).toBe(DEFAULT_GRID_START_HOUR);
  });

  it('never starts LATER than the default, even when the day begins at 10:00', () => {
    expect(deriveStartHour(['2027-05-22T08:00:00Z'], [], TZ)).toBe(DEFAULT_GRID_START_HOUR);
  });

  it('pulls the axis earlier for a session before the default hour', () => {
    // 05:30Z is 07:30 in Paris (CEST, +02:00).
    expect(deriveStartHour(['2027-05-22T05:30:00Z'], [], TZ)).toBe(7);
  });

  it('resolves the hour in the EVENT zone, not UTC', () => {
    // The same instant is 07:30 in Paris (CEST) but 06:30 in London (BST) —
    // the tz argument decides, and neither answer is the raw UTC 05:30.
    expect(deriveStartHour(['2027-05-22T05:30:00Z'], [], 'Europe/London')).toBe(6);
  });

  it('honours an early break bar', () => {
    expect(deriveStartHour([], ['06:30'], TZ)).toBe(6);
  });

  it('takes the earliest of sessions and breaks', () => {
    expect(deriveStartHour(['2027-05-22T05:30:00Z'], ['06:30'], TZ)).toBe(6);
  });

  it('ignores unparseable instants rather than collapsing to 0', () => {
    expect(deriveStartHour(['not-a-date'], [], TZ)).toBe(DEFAULT_GRID_START_HOUR);
  });

  it("keeps the organiser's own later hour, unless something starts before it", () => {
    expect(deriveStartHour([], ['10:00'], TZ, 9)).toBe(9);
    expect(deriveStartHour([], ['07:30'], TZ, 9)).toBe(7);
    expect(deriveStartHour([], ['10:00'], TZ, 6)).toBe(6);
  });
});
