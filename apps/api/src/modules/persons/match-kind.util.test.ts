import { describe, expect, it } from 'vitest';
import { computeMatchKind } from './match-kind.util';

/** Eight Fighters in double elimination: three winners rounds, four losers rounds, the grand final. */
const DOUBLE = { bracketSize: 8, wbRounds: 3, lbRounds: 4 };
const SINGLE = { bracketSize: 16 };

describe('computeMatchKind', () => {
  it.each([
    [1, 'WBQF'],
    [3, 'WBF'],
    [4, 'LB1'],
    [7, 'LB4'],
    [8, 'GF'],
    [9, 'GFR'],
  ])('names round %i of a double elimination %s', (round, roundToken) => {
    expect(computeMatchKind('double_elim', round, DOUBLE)).toEqual({
      kind: 'bracket',
      roundToken,
      swissRound: null,
    });
  });

  it.each([
    [0, 'PI'],
    [1, 'R16'],
    [2, 'QF'],
    [3, 'SF'],
    [4, 'F'],
  ])('names round %i of a single elimination %s', (round, roundToken) => {
    expect(computeMatchKind('single_elim', round, SINGLE)).toMatchObject({ roundToken });
  });

  it('names no round for a bracket bout made by hand', () => {
    expect(computeMatchKind('single_elim', null, SINGLE)).toEqual({
      kind: null,
      roundToken: null,
      swissRound: null,
    });
  });

  it('keeps a Pool and a Swiss round as they are', () => {
    expect(computeMatchKind('pool', null, null).kind).toBe('pool');
    expect(computeMatchKind('swiss', null, null, 3)).toEqual({
      kind: 'swiss',
      roundToken: null,
      swissRound: 3,
    });
  });
});
