import { describe, expect, it } from 'vitest';
import { recommendedRoundCount, totalDoubleElimMatches } from '@myclash/rules/scheduling';
import { DEFAULT_FORMAT, type TournamentFormat } from '@myclash/types/tournament-format';
import { estimateFormatBouts, headCount } from './format-estimate';

/**
 * Ruling 74: Marie presses Suggest on Friday, nothing drawn. Each part of each format gets its
 * time, sized from the cap (or those registered, whichever is larger). These are the bouts; the
 * minutes are Suggest's, as for a drawn part.
 */
const format = (over: Partial<TournamentFormat>): TournamentFormat => ({
  ...DEFAULT_FORMAT,
  ...over,
});

describe('headCount', () => {
  // A cap typed as a billion built a billion-Fighter estimate: Suggest stalled the API for everyone.
  it('counts no more than the largest cap a Tournament may have, whatever is stored', () => {
    expect(headCount({ cap: 1_000_000_000, entrants: 31, anyDrawn: false })).toBe(1000);
    expect(headCount({ cap: 1_000_000_000, entrants: 1200, anyDrawn: false })).toBe(1200);
  });

  it('nothing drawn: the cap, when it is larger than those registered', () => {
    expect(headCount({ cap: 48, entrants: 31, anyDrawn: false })).toBe(48);
  });

  it('more registered than the cap (added by hand): never fewer than are registered', () => {
    expect(headCount({ cap: 20, entrants: 24, anyDrawn: false })).toBe(24);
  });

  it('no cap: those registered; a part drawn: those registered, the field is known', () => {
    expect(headCount({ cap: null, entrants: 31, anyDrawn: false })).toBe(31);
    expect(headCount({ cap: 48, entrants: 31, anyDrawn: true })).toBe(31);
  });
});

describe('estimateFormatBouts', () => {
  it('the default format, 48 at Pools of 6: 8 Pools of 15 bouts, a bracket of 47 and its bronze', () => {
    const bouts = estimateFormatBouts(format({ poolSize: 6 }), 48);
    expect(bouts.poolRounds).toEqual([{ round: 1, perPoolCounts: Array(8).fill(15) }]);
    expect(bouts).toMatchObject({ swiss: 0, bracket: 48, finals: 2 });
  });

  it('no Pool size in the format: Pools of 8, the one default Generate uses', () => {
    const bouts = estimateFormatBouts(format({ ending: 'none' }), 48);
    expect(bouts.poolRounds[0]!.perPoolCounts).toEqual(Array(6).fill(28));
    expect(bouts.bracket).toBe(0);
  });

  it('two rounds with a cut of 16: round 2 is sized from those who go on', () => {
    const two = format({
      poolRounds: 2,
      cuts: [{ goOn: 16, by: 'overall', tiers: null }],
      poolSize: 4,
    });
    const bouts = estimateFormatBouts(two, 48);
    expect(bouts.poolRounds.map((r) => [r.round, r.perPoolCounts.length])).toEqual([
      [1, 12],
      [2, 4],
    ]);
    // The bracket takes round 2's field.
    expect(bouts.bracket).toBe(15 + 1);
  });

  it('levels with places only: each level its own Pools; the bracket takes the Upper level alone', () => {
    const tiers = format({
      poolRounds: 2,
      cuts: [{ goOn: 18, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }],
      poolSize: 4,
    });
    const bouts = estimateFormatBouts(tiers, 48);
    // Round 2: 18 Upper in 5 Pools (4, 4, 4, 3, 3), 30 Lower in 8 (six of 4, two of 3).
    expect(bouts.poolRounds[1]!.perPoolCounts).toEqual([6, 6, 6, 3, 3, 6, 6, 6, 6, 6, 6, 3, 3]);
    expect(bouts.bracket).toBe(17 + 1);
  });

  it('Swiss only, 21: ⌊21/2⌋ bouts a round, the recommended number of rounds', () => {
    const bouts = estimateFormatBouts(format({ start: 'swiss', ending: 'none' }), 21);
    expect(bouts).toEqual({
      poolRounds: [],
      swiss: recommendedRoundCount(21) * 10,
      bracket: 0,
      finals: 0,
    });
  });

  it('Swiss, then a bracket: the bracket takes the Swiss field', () => {
    const bouts = estimateFormatBouts(format({ start: 'swiss' }), 21);
    expect(bouts.bracket).toBe(20 + 1);
  });

  it('double elimination: its whole count, the grand final and its reset as the Finals', () => {
    const bouts = estimateFormatBouts(format({ ending: 'double_elim' }), 16);
    expect(bouts.bracket).toBe(totalDoubleElimMatches(16, { grandFinalReset: true }));
    expect(bouts.finals).toBe(2);
  });

  it('a bracket size is not a bout count: below the field it is refused at Generate, above it adds byes', () => {
    const sized = estimateFormatBouts(format({ start: 'none', bracketSize: 16 }), 24);
    expect(sized.bracket).toBe(23 + 1);
    expect(estimateFormatBouts(format({ start: 'none', bracketSize: 32 }), 24).bracket).toBe(24);
  });

  it('fewer than two: nothing to fight', () => {
    expect(estimateFormatBouts(DEFAULT_FORMAT, 1)).toEqual({
      poolRounds: [],
      swiss: 0,
      bracket: 0,
      finals: 0,
    });
  });

  it('a team format counts its teams: the same arithmetic over the number of teams', () => {
    // A team Tournament's cap counts teams (ruling 1347); its formats are among the three cards.
    const bouts = estimateFormatBouts(format({ poolSize: 4 }), 8);
    expect(bouts.poolRounds[0]!.perPoolCounts).toEqual([6, 6]);
    expect(bouts.bracket).toBe(8);
  });
});
