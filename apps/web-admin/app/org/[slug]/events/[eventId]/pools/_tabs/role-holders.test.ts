import { describe, expect, it } from 'vitest';
import { holdersOfPoolRole, holdersOfRole } from './role-holders';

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
