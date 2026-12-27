import { describe, expect, it } from 'vitest';
import { hemaRatingsRound } from './hema-ratings-format';
import type { SubmissionMatch } from './hema-ratings-submission';
import { match } from './hema-ratings.fixtures';

/**
 * Round naming for the HEMA Ratings submission, one suite per phase type.
 *
 * Split out of hema-ratings-submission.test.ts because this is the one column
 * of the submission whose wrong value cannot be walked back: the file goes to
 * the public hemaratings.com database, and a round accepted there under the
 * wrong name misreports every fighter in it.
 */
describe('hemaRatingsRound', () => {
  it('keeps the pool number rather than collapsing every pool to "Pools"', () => {
    expect(hemaRatingsRound(match({ id: 'm', poolSortOrder: 0 }))).toBe('Pool 1');
    expect(hemaRatingsRound(match({ id: 'm', poolSortOrder: 3 }))).toBe('Pool 4');
    expect(hemaRatingsRound(match({ id: 'm', poolSortOrder: null }))).toBe('Pools');
  });

  it('uses HEMA Ratings vocabulary for single elimination', () => {
    // The labels are the ones a bracket stores: a place in the round, but for the two medal bouts.
    const single = (bracketRound: number | null, matchLabel: string, rounds = 5) =>
      hemaRatingsRound(
        match({
          id: 'm',
          phaseType: 'single_elim',
          phaseConfig: { rounds },
          bracketRound,
          matchLabel,
        }),
      );
    expect(single(5, 'F')).toBe('Final');
    expect(single(5, 'BRONZE')).toBe('Bronze Final');
    expect(single(4, '1')).toBe('Semi Final');
    expect(single(4, '2')).toBe('Semi Final');
    expect(single(3, '1')).toBe('Quarter Final');
    expect(single(2, '3')).toBe('Round of 16');
    expect(single(1, '3')).toBe('Round of 32');
    expect(single(0, '1')).toBe('Play-ins');
    // A bout made by hand has no place in the bracket: never its bare number.
    expect(single(null, '7')).toBe('Elimination');
  });

  it('names double-elim rounds from the wb/lb split, ending at Final', () => {
    const de = (bracketRound: number) =>
      hemaRatingsRound(
        match({
          id: 'm',
          phaseType: 'double_elim',
          phaseConfig: { wbRounds: 3, lbRounds: 4 },
          bracketRound,
        }),
      );
    expect(de(0)).toBe('Play-ins');
    expect(de(1)).toBe('Winners Quarter Final');
    expect(de(2)).toBe('Winners Semi Final');
    expect(de(3)).toBe('Winners Final');
    expect(de(4)).toBe('Losers Round 1');
    expect(de(7)).toBe('Losers Round 4');
    expect(de(8)).toBe('Final');
    expect(de(9)).toBe('Final (reset)');
  });

  it('falls back to the match label when the bracket config is missing', () => {
    expect(
      hemaRatingsRound(
        match({ id: 'm', phaseType: 'double_elim', phaseConfig: null, matchLabel: 'GF' }),
      ),
    ).toBe('GF');
  });

  it('names Swiss rounds, and NEVER submits one as an elimination bout', () => {
    const swiss = (over: Partial<SubmissionMatch> = {}) =>
      hemaRatingsRound(match({ id: 'm', phaseType: 'swiss', poolSortOrder: null, ...over }));

    expect(swiss({ swissRound: 1 })).toBe('Swiss Round 1');
    expect(swiss({ swissRound: 5 })).toBe('Swiss Round 5');
    // Degrades to the phase name, not to a knockout label, when the round is
    // unknown — and a stray match label must not win over it either.
    expect(swiss({ swissRound: null })).toBe('Swiss');
    expect(swiss({ swissRound: null, matchLabel: 'SW-R2-M1' })).toBe('Swiss');

    for (const round of [null, 1, 9]) {
      expect(swiss({ swissRound: round })).not.toBe('Elimination');
    }
  });
});
