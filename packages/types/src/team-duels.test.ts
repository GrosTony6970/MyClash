import { describe, expect, it } from 'vitest';
import { duelsRefusal, type DuelsFormat } from './team-duels';

/** Four duels in the Pools (an even count), three in the bracket and the finals. */
const DUELS: NonNullable<DuelsFormat['teamDuels']> = {
  pool: { count: 4, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};

describe('duelsRefusal (slice 6 plan, call 20)', () => {
  it('takes a team Tournament with duels and one round in every phase', () => {
    const single = { pool: 1, swiss: 1, bracket: 1, finals: 1 };
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: single }, 'team')).toBeNull();
    expect(duelsRefusal({ teamDuels: DUELS }, 'team')).toBeNull();
  });

  it('ignores a Swiss best-of: no team bout is Swiss', () => {
    const swiss = { pool: 1, swiss: 3, bracket: 1, finals: 1 };
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: swiss }, 'team')).toBeNull();
  });

  it('refuses best-of above 1 in a Pool, bracket or finals phase', () => {
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: { pool: 3 } }, 'team')).toEqual({
      code: 'duels_with_best_of',
    });
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: { bracket: 3 } }, 'team')).toEqual({
      code: 'duels_with_best_of',
    });
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: { pool: 1, finals: 3 } }, 'team')).toEqual({
      code: 'duels_with_best_of',
    });
  });

  it('refuses duels on an individual Tournament, before its best-of', () => {
    expect(duelsRefusal({ teamDuels: DUELS }, 'individual')).toEqual({
      code: 'duels_on_individual',
    });
    expect(duelsRefusal({ teamDuels: DUELS, bestOf: { pool: 3 } }, 'individual')).toEqual({
      code: 'duels_on_individual',
    });
  });

  it('has nothing to refuse in a format with no duels, whatever its best-of or kind', () => {
    expect(duelsRefusal({ bestOf: { pool: 3 } }, 'team')).toBeNull();
    expect(duelsRefusal({ bestOf: { bracket: 5 } }, 'individual')).toBeNull();
    expect(duelsRefusal({}, 'individual')).toBeNull();
  });
});
