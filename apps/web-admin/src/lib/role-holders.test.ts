import { describe, expect, it } from 'vitest';
import { holdersOfPoolRole, holdersOfRole, offeredFor } from './role-holders';

const referee = (refereeId: string, role = 'assessor') => ({
  role,
  refereeId,
  refereeName: refereeId.toUpperCase(),
});
const bout = (...referees: ReturnType<typeof referee>[]) => ({ referees });

describe('who holds a role, for the Pools page dropdowns', () => {
  it('names nobody, one person, or both assessors, in one order', () => {
    expect(holdersOfRole(bout(referee('x', 'table')), 'assessor')).toEqual({
      value: '',
      names: [],
    });
    expect(holdersOfRole(bout(referee('anna')), 'assessor')).toEqual({
      value: 'anna',
      names: ['ANNA'],
    });
    const both = { value: 'anna,leo', names: ['ANNA', 'LEO'] };
    expect(holdersOfRole(bout(referee('anna'), referee('leo')), 'assessor')).toEqual(both);
    expect(holdersOfRole(bout(referee('leo'), referee('anna')), 'assessor')).toEqual(both);
  });

  it('offers who has the role, and everybody while nobody has it', () => {
    const people = [
      { id: 'anna', roles: ['assessor', 'table'] },
      { id: 'leo', roles: ['table'] },
    ];
    const offered = (role: string) => offeredFor(role, people, (p) => p.roles).map((p) => p.id);
    expect(offered('assessor')).toEqual(['anna']);
    expect(offered('table')).toEqual(['anna', 'leo']);
    expect(offered('director')).toEqual(['anna', 'leo']);
  });

  it('a Pool shows who holds the role on every bout, else "mixed"', () => {
    const both = [bout(referee('anna'), referee('leo')), bout(referee('leo'), referee('anna'))];
    expect(holdersOfPoolRole(both, 'assessor')).toEqual({
      value: 'anna,leo',
      names: ['ANNA', 'LEO'],
    });
    expect(holdersOfPoolRole([...both, bout(referee('anna'))], 'assessor')).toBe('mixed');
    expect(holdersOfPoolRole([], 'assessor')).toEqual({ value: '', names: [] });
  });
});
