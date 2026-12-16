/**
 * A Tournament's stored format (`tournaments.format_json`, migration 0313) read as a format, and
 * the order of its phases in a list or an export.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FORMAT,
  FORMAT_ENDINGS,
  FORMAT_STARTS,
  formatIssues as issuesOfFormat,
  formatOrDamaged,
  phaseOrderOf,
  storedUses,
  tournamentFormatOf,
  type PoolRound,
  type RoundCut,
} from './tournament-format';

/** The rules of a format of these cuts (one round more than cuts). */
const formatIssues = (cuts: RoundCut[]) =>
  issuesOfFormat({ ...DEFAULT_FORMAT, poolRounds: (cuts.length + 1) as PoolRound, cuts });

const DEFAULT_CUT: RoundCut = { goOn: 8, by: 'overall', tiers: null };

// S3: the rules of the start and the ending, beside the cuts' (one owner, the API and the screen).
describe('the rules of the start and the ending', () => {
  it('a format runs something: no start and no ending is empty', () => {
    expect(issuesOfFormat({ ...DEFAULT_FORMAT, start: 'none', ending: 'none' })).toEqual([
      { path: ['ending'], rule: 'format_empty' },
    ]);
    expect(issuesOfFormat({ ...DEFAULT_FORMAT, start: 'none' })).toEqual([]);
    expect(issuesOfFormat({ ...DEFAULT_FORMAT, ending: 'none' })).toEqual([]);
  });

  it('two or three rounds need a start of Pools', () => {
    const twoRounds = { ...DEFAULT_FORMAT, poolRounds: 2 as const, cuts: [DEFAULT_CUT] };
    expect(issuesOfFormat({ ...twoRounds, start: 'swiss' })).toEqual([
      { path: ['poolRounds'], rule: 'rounds_need_pools' },
    ]);
    expect(issuesOfFormat({ ...twoRounds, start: 'pools-swiss' })).toHaveLength(1);
    expect(issuesOfFormat({ ...twoRounds, start: 'none' })).toHaveLength(1);
    expect(issuesOfFormat(twoRounds)).toEqual([]);
  });

  it('a Pool size is 3 to 12, a bracket size one Generate bracket takes; none is the page’s own', () => {
    const sized = (poolSize: number | null, bracketSize: number | null) =>
      issuesOfFormat({ ...DEFAULT_FORMAT, poolSize, bracketSize });
    expect(sized(3, 4)).toEqual([]);
    expect(sized(12, 128)).toEqual([]);
    expect(sized(null, null)).toEqual([]);
    expect(sized(2, 256)).toEqual([
      { path: ['poolSize'], rule: 'pool_size' },
      { path: ['bracketSize'], rule: 'bracket_size' },
    ]);
    // 12 is within 2 and 128, but no bracket has 12 places.
    expect(sized(13, 12)).toHaveLength(2);
    expect(sized(6.5, null)).toEqual([{ path: ['poolSize'], rule: 'pool_size' }]);
  });

  // The review of S3: a size the screen hides (a card without that phase kept it) blocks nothing.
  it('a size the format does not use is no rule', () => {
    const bracketOnly = { ...DEFAULT_FORMAT, start: 'none' as const, poolSize: 1 };
    expect(issuesOfFormat(bracketOnly)).toEqual([]);
    const poolsOnly = { ...DEFAULT_FORMAT, ending: 'none' as const, bracketSize: 12 };
    expect(issuesOfFormat(poolsOnly)).toEqual([]);
  });
});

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

/** What S3 added, as a format stored before it reads them. */
const OLDER = { start: 'pools', ending: 'single_elim', poolSize: null, bracketSize: null };

describe('tournamentFormatOf', () => {
  it('reads a Tournament with no stored format as Pools, then single elimination', () => {
    expect(tournamentFormatOf(null)).toEqual(DEFAULT_FORMAT);
    expect(tournamentFormatOf(undefined)).toEqual(DEFAULT_FORMAT);
    expect(DEFAULT_FORMAT).toEqual({ poolRounds: 1, cuts: [], ranking: 'last-round', ...OLDER });
  });

  // Part 2 stored cuts without levels (S2 part 3): such a cut reads `tiers: null`.
  it('reads a part 2 cut without tiers as tiers null', () => {
    expect(tournamentFormatOf(TWO_ROUNDS)).toEqual({
      ...TWO_ROUNDS,
      ...OLDER,
      cuts: [{ goOn: 24, by: 'overall', tiers: null }],
    });
  });

  it('reads stored tiers as they are', () => {
    const tiers = { lower: 16, back: { way: 'seats', seats: 2 } };
    const stored = { ...TWO_ROUNDS, ...OLDER, cuts: [{ goOn: 16, by: 'overall', tiers }] };
    expect(tournamentFormatOf(stored)).toEqual(stored);
  });

  // S3: a format stored before the cards has no start, ending or sizes; it reads as the default's.
  it('reads a stored start, ending and sizes as they are', () => {
    const stored = {
      poolRounds: 1,
      cuts: [],
      ranking: 'last-round',
      start: 'swiss',
      ending: 'double_elim',
      poolSize: 6,
      bracketSize: 16,
    };
    expect(tournamentFormatOf(stored)).toEqual(stored);
  });

  // The review of S3 (finding 5): one list each, which the API's schema and Custom read too.
  it('reads every start and every ending of the one lists, and the lists are whole', () => {
    expect(FORMAT_STARTS).toEqual(['pools', 'swiss', 'pools-swiss', 'none']);
    expect(FORMAT_ENDINGS).toEqual(['none', 'single_elim', 'double_elim']);
    for (const start of FORMAT_STARTS) {
      expect(tournamentFormatOf({ ...DEFAULT_FORMAT, start }).start).toBe(start);
    }
    for (const ending of FORMAT_ENDINGS) {
      expect(tournamentFormatOf({ ...DEFAULT_FORMAT, ending }).ending).toBe(ending);
    }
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
    ['an unknown start', { ...TWO_ROUNDS, start: 'triple' }],
    ['an unknown ending', { ...TWO_ROUNDS, ending: 'round_robin' }],
    ['a size that is no number', { ...TWO_ROUNDS, poolSize: '6' }],
    ['a size that is no whole number', { ...TWO_ROUNDS, bracketSize: 7.5 }],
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
  ])('throws on a value that is no format, and a list reads it as damaged: %s', (_, stored) => {
    expect(() => tournamentFormatOf(stored)).toThrow(/format/);
    // Ruling 69: the Event list and the pickers read each row; only this one says the fault.
    expect(formatOrDamaged(stored)).toBe('damaged');
    expect(storedUses(formatOrDamaged(stored))).toEqual({
      pools: true,
      swiss: true,
      bracket: true,
      doubleElim: true,
    });
  });

  it('a list reads a format as the reader of one does', () => {
    expect(formatOrDamaged(null)).toBe(DEFAULT_FORMAT);
    expect(formatOrDamaged({ ...DEFAULT_FORMAT, start: 'swiss' })).toEqual({
      ...DEFAULT_FORMAT,
      start: 'swiss',
    });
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
