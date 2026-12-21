import { describe, expect, it } from 'vitest';
import { boardHealthStatus, summariseBoard, summariseRosterHealth } from './board-diagnostics';

/** A place of a unit of two bouts; `held`: on how many of them somebody is. */
const slot = (
  overrides: Partial<{ role: string; assigned: boolean; held: number; reasons: string[] }> = {},
) => ({
  slotIndex: 0,
  displayName: null,
  allowedSkillIds: [overrides.role ?? 'arbitre_declarant'],
  role: overrides.role ?? 'arbitre_declarant',
  assignment: overrides.assigned
    ? { id: 'a', userId: null, personId: 'p', displayName: 'X', status: 's', autoAssigned: true }
    : null,
  holders: overrides.assigned
    ? [{ personId: 'p', displayName: 'X', bouts: overrides.held ?? 2 }]
    : [],
  boutsHeld: overrides.assigned ? (overrides.held ?? 2) : 0,
  missingReasons: overrides.reasons ?? [],
  candidates: { recommended: [], warning: [], blocked: [] },
});

describe('summariseBoard', () => {
  it('counts total slots, filled slots, and reasons across pools', () => {
    const board = {
      pools: [
        {
          boutCount: 2,
          roleSlots: [
            slot({ assigned: true }),
            slot({ reasons: ['no_qualified_users'] }),
            slot({ reasons: ['referees_overlap'] }),
          ],
        },
        {
          boutCount: 2,
          roleSlots: [slot({ assigned: true }), slot({ reasons: ['referees_overlap'] })],
        },
      ],
    };
    const summary = summariseBoard(board);
    expect(summary.totalSlots).toBe(5);
    expect(summary.filledSlots).toBe(2);
    expect(summary.byReason).toEqual({
      no_qualified_users: 1,
      referees_overlap: 2,
    });
  });

  it('counts a place held on some of the bouts only as open, for the coverage and the roster', () => {
    const board = {
      pools: [{ boutCount: 2, roleSlots: [slot({ assigned: true, held: 1 })] }],
      candidates: [],
    };
    expect(summariseBoard(board)).toMatchObject({ totalSlots: 1, filledSlots: 0 });
    expect(summariseRosterHealth(board, (role) => role)).toMatchObject([{ slotsOpen: 1 }]);
  });

  it('a unit whose every bout has started has no place to fill, and no reason to give', () => {
    const board = {
      pools: [
        {
          boutCount: 2,
          everyBoutStarted: true as const,
          roleSlots: [slot({ assigned: true }), slot({ reasons: ['referees_overlap'] })],
        },
      ],
      candidates: [],
    };
    expect(summariseBoard(board)).toEqual({ totalSlots: 1, filledSlots: 1, byReason: {} });
    expect(summariseRosterHealth(board, (role) => role)).toEqual([]);
  });

  it('returns zeros for an empty board', () => {
    expect(summariseBoard({ pools: [] })).toEqual({ totalSlots: 0, filledSlots: 0, byReason: {} });
  });
});

describe('summariseRosterHealth', () => {
  it('flags skills where open slots exceed qualified candidates', () => {
    const board = {
      pools: [
        {
          boutCount: 2,
          roleSlots: [slot({ role: 'arbitre_declarant' }), slot({ role: 'arbitre_declarant' })],
        },
        { boutCount: 2, roleSlots: [slot({ role: 'arbitre_declarant', assigned: true })] },
      ],
      candidates: [{ personId: 'p1', qualifications: [{ role: 'arbitre_declarant', rating: 4 }] }],
    };
    const health = summariseRosterHealth(board, (role) => `${role} named`);
    expect(health).toEqual([
      {
        skillId: 'arbitre_declarant',
        skillName: 'arbitre_declarant named',
        slotsOpen: 2,
        qualifiedCount: 1,
        shortBy: 1,
      },
    ]);
  });

  it('reports shortBy 0 when there are enough qualified referees', () => {
    const board = {
      pools: [{ boutCount: 2, roleSlots: [slot({ role: 'arbitre_table' })] }],
      candidates: [
        { personId: 'p1', qualifications: [{ role: 'arbitre_table', rating: 3 }] },
        { personId: 'p2', qualifications: [{ role: 'arbitre_table', rating: 4 }] },
      ],
    };
    const health = summariseRosterHealth(board, () => 'Table');
    expect(health[0]?.shortBy).toBe(0);
  });
});

describe('boardHealthStatus', () => {
  const clean = {
    openSlots: 0,
    rosterShort: false,
    impossible: 0,
    discouraged: 0,
    capacity: 0,
    deadEnds: 0,
  };

  it('is "healthy" when everything is filled and there are no problems', () => {
    expect(boardHealthStatus(clean)).toBe('healthy');
  });

  it('is "gaps" (amber) for unfilled slots, an unconfirmed Discouraged duty, or capacity', () => {
    expect(boardHealthStatus({ ...clean, openSlots: 2 })).toBe('gaps');
    expect(boardHealthStatus({ ...clean, discouraged: 1 })).toBe('gaps');
    // "Not enough referees at this time" never blocks (ADR-016): amber, not red.
    expect(boardHealthStatus({ ...clean, capacity: 1 })).toBe('gaps');
  });

  it('is "conflict" (red) for an Impossible duty or a slot nobody may fill', () => {
    expect(boardHealthStatus({ ...clean, impossible: 1 })).toBe('conflict');
    expect(boardHealthStatus({ ...clean, deadEnds: 1 })).toBe('conflict');
    expect(boardHealthStatus({ ...clean, impossible: 1, discouraged: 3 })).toBe('conflict');
  });

  it('is "shortage" when a skill has too few qualified referees', () => {
    expect(boardHealthStatus({ ...clean, openSlots: 3, rosterShort: true })).toBe('shortage');
  });
});
