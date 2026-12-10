import { describe, expect, it } from 'vitest';
import { replacedOut, TEAM_OUT_STATUSES, teamOutStatusOf } from './team-out';

/**
 * Ruling 1364 ("Skip only if replaced"): the overall standings 1 Anna, 2 Ben, 3 Chloé, 3 Dan,
 * 5 Eve; who of the movable ones gives the seat away, for a number of seats.
 */
describe('replacedOut', () => {
  const row = (rank: number, movable = false) => ({ rank, movable });
  const BEN_OUT = [row(1), row(2, true), row(3), row(3), row(5)];

  it('four seats, four entrants still in: Ben (out) is replaced', () => {
    expect(replacedOut(BEN_OUT, 4)).toEqual([false, true, false, false, false]);
  });

  it('five seats, four entrants still in: nobody can take Ben’s seat, he keeps it', () => {
    expect(replacedOut(BEN_OUT, 5)).toEqual([false, false, false, false, false]);
  });

  it('nothing movable: nothing replaced', () => {
    expect(replacedOut([row(1), row(2), row(3)], 2)).toEqual([false, false, false]);
  });

  it('two movable, one seat left for them: the better rank keeps it', () => {
    const rows = [row(1, true), row(2, true), row(3), row(4), row(5)];
    expect(replacedOut(rows, 4)).toEqual([false, true, false, false, false]);
  });

  it('movable rows tied at the cut: the first in input order keeps the seat', () => {
    const rows = [row(1), row(2, true), row(2, true)];
    expect(replacedOut(rows, 2)).toEqual([false, false, true]);
  });

  it('ranks, not input order, decide between movable rows', () => {
    const rows = [row(3, true), row(1), row(2, true)];
    expect(replacedOut(rows, 2)).toEqual([true, false, false]);
  });

  it('more entrants in than seats: every movable row is replaced, none below zero', () => {
    expect(replacedOut([row(1, true), row(2), row(3), row(4, true)], 1)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });
});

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
