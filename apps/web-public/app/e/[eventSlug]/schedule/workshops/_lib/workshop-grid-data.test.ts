import { describe, expect, it } from 'vitest';
import { computeGridEndSlot, DEFAULT_GRID_END_HOUR, GRID_START_HOUR } from '@myclash/schedule-core';
import { dayEndSlot } from './workshop-grid-window';

describe('dayEndSlot', () => {
  it('floors at the default end hour', () => {
    // 08:00 → 20:00 is 12h = 144 slots.
    expect(dayEndSlot(GRID_START_HOUR, [])).toBe(144);
  });

  it('grows to cover a late block, rounded up to a whole hour', () => {
    // A block ending at slot 150 (20:30) extends the axis to 21:00 = 156.
    expect(dayEndSlot(GRID_START_HOUR, [150])).toBe(156);
  });

  it('clamps at midnight', () => {
    expect(dayEndSlot(GRID_START_HOUR, [10_000])).toBe((24 - GRID_START_HOUR) * 12);
  });

  it('accounts for an earlier start hour in the floor', () => {
    // 07:00 → 20:00 is 13h = 156 slots.
    expect(dayEndSlot(7, [])).toBe((DEFAULT_GRID_END_HOUR - 7) * 12);
  });

  it('agrees with computeGridEndSlot when the axis starts at the default hour', () => {
    for (const latest of [0, 100, 144, 150, 200]) {
      expect(dayEndSlot(GRID_START_HOUR, [latest])).toBe(
        computeGridEndSlot({ blockEndSlots: [latest], breakEndSlots: [], dayEndHHMM: null }),
      );
    }
  });
});
