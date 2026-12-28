import { describe, expect, it } from 'vitest';
import { newBreakDraftFromCell } from './new-break-draft';

describe('newBreakDraftFromCell', () => {
  it('snaps the cell to 15 min and spans 30 min by default', () => {
    // slot 14 = 09:10 → snaps to 09:15, +30 min → 09:45.
    expect(newBreakDraftFromCell(14, 'Break', 8, '19:00')).toEqual({
      label: 'Break',
      startHHMM: '09:15',
      endHHMM: '09:45',
      liceIds: [],
      colorHex: '',
      boutLengthMinutes: null,
    });
  });

  it('ends at midnight at the latest', () => {
    // Slot 189 is the 23:45 row of a grid that opens at 08:00.
    const draft = newBreakDraftFromCell(189, 'Break', 8, '23:59');
    expect([draft.startHHMM, draft.endHHMM]).toEqual(['23:30', '24:00']);
  });

  it('ends when the day does, clicked on its last rows', () => {
    // The 18:45 row of a day that ends at 19:00, then at 18:30 on an axis drawn to 19:00.
    const spanOf = (closes: string) => {
      const { startHHMM, endHHMM } = newBreakDraftFromCell(129, 'Break', 8, closes);
      return [startHHMM, endHHMM];
    };
    expect(spanOf('19:00')).toEqual(['18:30', '19:00']);
    expect(spanOf('18:30')).toEqual(['18:00', '18:30']);
  });

  it("counts the slot from the grid's own first hour", () => {
    // A grid that opens at 07:00: its slot 84 is the 14:00 row.
    const draft = newBreakDraftFromCell(84, 'Break', 7, '19:00');
    expect(draft.startHHMM).toBe('14:00');
    expect(draft.endHHMM).toBe('14:30');
  });
});
