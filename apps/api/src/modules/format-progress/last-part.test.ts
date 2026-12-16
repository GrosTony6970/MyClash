import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, type TournamentFormat } from '@myclash/types/tournament-format';
import { lastPartOf } from './last-part';

const format = (over: Partial<TournamentFormat>): TournamentFormat => ({
  ...DEFAULT_FORMAT,
  ...over,
});

describe('lastPartOf: the last part comes from the format, never from what exists', () => {
  it('a bracket ending is the last part, whatever comes before', () => {
    expect(lastPartOf(format({ ending: 'single_elim' }))).toEqual({ kind: 'bracket' });
    expect(lastPartOf(format({ start: 'swiss', ending: 'double_elim' }))).toEqual({
      kind: 'bracket',
    });
  });

  it('no bracket after a Swiss phase: the Swiss phase', () => {
    expect(lastPartOf(format({ start: 'swiss', ending: 'none' }))).toEqual({ kind: 'swiss' });
    expect(lastPartOf(format({ start: 'pools-swiss', ending: 'none' }))).toEqual({
      kind: 'swiss',
    });
  });

  it('Pools only: the last pool round of the format', () => {
    const twoRounds = format({
      ending: 'none',
      poolRounds: 2,
      cuts: [{ goOn: 16, by: 'overall', tiers: null }],
    });
    expect(lastPartOf(twoRounds)).toEqual({ kind: 'pools', round: 2 });
    expect(lastPartOf(format({ ending: 'none' }))).toEqual({ kind: 'pools', round: 1 });
  });

  it('no start: the bracket', () => {
    expect(lastPartOf(format({ start: 'none', ending: 'single_elim' }))).toEqual({
      kind: 'bracket',
    });
  });
});
