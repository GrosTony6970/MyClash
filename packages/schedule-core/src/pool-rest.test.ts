import { describe, expect, it } from 'vitest';
import { boutsBeforeRest, sheetRestFor } from './pool-rest';

describe('the rest of a Pool', () => {
  it("is the Tournament's own when it has one, zero included, else the Event's", () => {
    const sheet = {
      minRestMinutes: 10,
      tournaments: [{ tournamentId: 'sabre', minRestMinutes: 0 }, { tournamentId: 'rapier' }],
    };
    expect(['sabre', 'rapier', 'longsword'].map((id) => sheetRestFor(sheet, id))).toEqual([
      0, 10, 10,
    ]);
  });

  it('falls after half of the queue, rounded down, and never for one bout', () => {
    expect([15, 6, 2, 1, 0].map(boutsBeforeRest)).toEqual([7, 3, 1, 0, 0]);
  });
});
