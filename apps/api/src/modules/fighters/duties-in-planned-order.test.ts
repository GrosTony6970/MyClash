import { describe, expect, it } from 'vitest';
import { dutiesInPlannedOrder } from './duties-in-planned-order';

/**
 * Rita refereed a Pool and a final. Her duties come page after page by their own random id, so in
 * no order: M07 before M02, the final first. Her history lists them by planned time, then by the
 * bout's code: M02 and M10 were planned at the same minute, M02 first; a bout with no time last.
 */
const duty = (id: string, scheduledAt: string | null, code: string | null) => ({
  id,
  match_id: `m-${id}`,
  matches: { id: `m-${id}`, scheduled_at: scheduledAt, match_number_label: code },
});

describe("a referee's duties in planned order", () => {
  it('sorts by planned time, then by the bout’s code, each with none last', () => {
    const read = [
      duty('a', '2026-03-01T15:00:00+00:00', 'F1'),
      duty('b', '2026-03-01T10:20:00+00:00', 'L01-P01-M07'),
      duty('c', null, 'L01-P01-M03'),
      duty('d', '2026-03-01T10:00:00+00:00', 'L01-P01-M10'),
      duty('e', '2026-03-01T10:00:00+00:00', 'L01-P01-M02'),
      duty('f', '2026-03-01T10:00:00+00:00', null),
    ];

    expect(dutiesInPlannedOrder(read).map((row) => row.id)).toEqual(['e', 'd', 'f', 'b', 'a', 'c']);
  });

  it('keeps two duties of one bout side by side, in the order read', () => {
    const both = [duty('x', null, 'M1'), duty('y', null, 'M1')];
    expect(dutiesInPlannedOrder(both).map((row) => row.id)).toEqual(['x', 'y']);
  });
});
