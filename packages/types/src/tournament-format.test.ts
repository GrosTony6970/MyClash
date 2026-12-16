/**
 * A Tournament's stored format (`tournaments.format_json`, migration 0313) read as a format, and
 * the order of its phases in a list or an export.
 */
import { describe, expect, it } from 'vitest';
import {
  ONE_ROUND,
  formatIssues,
  phaseOrderOf,
  tournamentFormatOf,
  type RoundCut,
} from './tournament-format';

// The rules a save keeps, one owner for the API's refusal and the screen's words (S2 part 3).
describe('the rules of the cuts', () => {
  const cut = (goOn: number | null, tiers: RoundCut['tiers'] = null): RoundCut => ({
    goOn,
    by: 'overall',
    tiers,
  });
  const seats = (n: number, lower: number | null = 8) => ({
    lower,
    back: { way: 'seats' as const, seats: n },
  });

  it('levels need a number for the Upper level', () => {
    expect(formatIssues([cut(null, seats(2))])).toEqual([
      { path: ['cuts', 0, 'goOn'], rule: 'tiers_need_upper' },
    ]);
  });

  it('the Lower seats leave the Upper level a seat of the next round, or there is no next cut', () => {
    expect(formatIssues([cut(16, seats(8)), cut(8)])).toEqual([
      { path: ['cuts', 0, 'tiers', 'back', 'seats'], rule: 'lower_seats_fill_next' },
    ]);
    expect(formatIssues([cut(16, seats(7)), cut(8)])).toEqual([]);
    expect(formatIssues([cut(16, seats(9))])).toEqual([]);
  });

  it('no more go on to round 3 than fought round 2: the Upper level, plus the Lower one unless places only', () => {
    expect(formatIssues([cut(8), cut(9)])).toEqual([
      { path: ['cuts', 1, 'goOn'], rule: 'round_three_too_many' },
    ]);
    expect(formatIssues([cut(8, seats(2, 8)), cut(16)])).toEqual([]);
    expect(formatIssues([cut(8, seats(2, 8)), cut(17)])).toHaveLength(1);
    const places = { lower: 8, back: { way: 'places' as const } };
    expect(formatIssues([cut(8, places), cut(9)])).toHaveLength(1);
    expect(formatIssues([cut(8, seats(2, null)), cut(400)])).toEqual([]);
  });
});

const TWO_ROUNDS = {
  poolRounds: 2,
  cuts: [{ goOn: 24, by: 'overall' }],
  ranking: 'stage-first',
};

describe('tournamentFormatOf', () => {
  it('reads a Tournament with no stored format as one round', () => {
    expect(tournamentFormatOf(null)).toEqual(ONE_ROUND);
    expect(tournamentFormatOf(undefined)).toEqual(ONE_ROUND);
    expect(ONE_ROUND).toEqual({ poolRounds: 1, cuts: [], ranking: 'last-round' });
  });

  // Part 2 stored cuts without levels (S2 part 3): such a cut reads `tiers: null`.
  it('reads a part 2 cut without tiers as tiers null', () => {
    expect(tournamentFormatOf(TWO_ROUNDS)).toEqual({
      ...TWO_ROUNDS,
      cuts: [{ goOn: 24, by: 'overall', tiers: null }],
    });
  });

  it('reads stored tiers as they are', () => {
    const tiers = { lower: 16, back: { way: 'seats', seats: 2 } };
    const stored = { ...TWO_ROUNDS, cuts: [{ goOn: 16, by: 'overall', tiers }] };
    expect(tournamentFormatOf(stored)).toEqual(stored);
  });

  it.each([
    ['four rounds', { ...TWO_ROUNDS, poolRounds: 4 }],
    ['no rounds', { ...TWO_ROUNDS, poolRounds: undefined }],
    ['a cut short', { ...TWO_ROUNDS, cuts: [] }],
    ['a cut too many', { ...TWO_ROUNDS, poolRounds: 1 }],
    ['an unknown card', { ...TWO_ROUNDS, ranking: 'best-of' }],
    ['an unknown way to choose', { ...TWO_ROUNDS, cuts: [{ goOn: 24, by: 'random' }] }],
    ['a number that is no number', { ...TWO_ROUNDS, cuts: [{ goOn: '24', by: 'overall' }] }],
    ['a string', '{"poolRounds":2}'],
    [
      'seats 0',
      {
        ...TWO_ROUNDS,
        cuts: [
          { goOn: 16, by: 'overall', tiers: { lower: null, back: { way: 'seats', seats: 0 } } },
        ],
      },
    ],
    [
      'a way back it does not know',
      {
        ...TWO_ROUNDS,
        cuts: [{ goOn: 16, by: 'overall', tiers: { lower: null, back: { way: 'swap' } } }],
      },
    ],
    [
      'a Lower number that is no number',
      {
        ...TWO_ROUNDS,
        cuts: [{ goOn: 16, by: 'overall', tiers: { lower: '8', back: { way: 'places' } } }],
      },
    ],
  ])('throws on a value that is no format: %s', (_, stored) => {
    expect(() => tournamentFormatOf(stored)).toThrow(/format/);
  });
});

describe('phaseOrderOf', () => {
  it('puts the pool rounds first, then the Swiss phase, then the bracket', () => {
    const phases = [
      { type: 'pool', round: 1 },
      { type: 'pool', round: 2 },
      { type: 'pool', round: 3 },
      { type: 'swiss' },
      { type: 'double_elim' },
    ];
    expect(phases.map(phaseOrderOf)).toEqual([1, 2, 3, 4, 5]);
    expect(phaseOrderOf({ type: 'single_elim', round: 1 })).toBe(5);
  });

  it('reads a Pool phase with no round, as an old archive holds it, as round 1', () => {
    expect(phaseOrderOf({ type: 'pool' })).toBe(1);
    expect(phaseOrderOf({ type: 'pool', round: null })).toBe(1);
  });
});
