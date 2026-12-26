import { singleElimBracket } from '@myclash/rules/scheduling';
import { describe, expect, it } from 'vitest';
import { sideSource } from './schedule-grid.service';

describe('sideSource', () => {
  it.each([
    ['winner_of', 'winner of R1P1', { kind: 'winner_of', ref: 'R1P1' }],
    ['loser_of', 'loser of R4P2', { kind: 'loser_of', ref: 'R4P2' }],
    ['winner_of', 'R1P1', { kind: 'winner_of', ref: 'R1P1' }],
    ['seed', 'seed 3', { kind: 'seed', ref: '3' }],
  ])('reads %s %j', (type, ref, source) => {
    expect(sideSource(type, ref)).toEqual(source);
  });

  it('leaves no word of the generator in a first round', () => {
    const { homeSource, sourceAType } = singleElimBracket(8).slots[0]!;
    expect(sideSource(sourceAType, homeSource)).toEqual({ kind: 'seed', ref: '1' });
  });

  it('is null for a source no screen has words for, and for none', () => {
    expect(sideSource('made_up', 'foo')).toBeNull();
    expect(sideSource(null, 'R1P1')).toBeNull();
    expect(sideSource('winner_of', null)).toBeNull();
  });
});
