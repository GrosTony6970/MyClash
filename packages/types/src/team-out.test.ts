import { describe, expect, it } from 'vitest';
import { TEAM_OUT_STATUSES, teamOutStatusOf } from './team-out';

describe('teamOutStatusOf', () => {
  it.each(TEAM_OUT_STATUSES)('reads %s as itself', (status) => {
    expect(teamOutStatusOf(status)).toBe(status);
  });

  it('holds the two words of ruling 1341, and no other', () => {
    expect([...TEAM_OUT_STATUSES]).toEqual(['withdrawn', 'disqualified']);
  });

  // Total: a value 0308's check would refuse, or a value the read did not carry, is "in".
  it.each([null, undefined, 'out', '', 'Withdrawn', 1, {}, ['withdrawn']])(
    'reads %j as in (null)',
    (raw) => {
      expect(teamOutStatusOf(raw)).toBeNull();
    },
  );
});
