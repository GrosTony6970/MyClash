import { describe, expect, it } from 'vitest';
import { computeFinalRanking } from './final-ranking';
import { mk, poolEntry, resetSlotIds } from './final-ranking-test-helpers';

/**
 * The final ranking follows the Pool standings, tie-breaks included (decision 40). The story: a
 * bracket of 4 (Ada beats Zed, Bea beats Yan, Ada beats Bea). Below it, Xia and Wil never reached
 * the bracket. In the Pools, Zed and Yan had the same score, and so had Xia and Wil: the ruleset's
 * next tie-break (fewer doubles) put Zed above Yan and Xia above Wil. The alphabet says otherwise.
 */
function bracket() {
  resetSlotIds(0);
  return [mk(1, 1, 'ada', 5, 'zed', 2), mk(1, 2, 'bea', 5, 'yan', 2), mk(2, 1, 'ada', 5, 'bea', 3)];
}
// Pool places: Ada 1, Bea 2, Zed 3, Yan 4, Xia 5, Wil 6; scores level in pairs.
const POOLS = [
  poolEntry('ada', 9, 1),
  poolEntry('bea', 8, 2),
  poolEntry('zed', 7, 3),
  poolEntry('yan', 7, 4),
  poolEntry('xia', 5, 5),
  poolEntry('wil', 5, 6),
];

describe('the final places, by the Pool standings', () => {
  it('two losers of one bracket round, level on score: the Pool standings part them', () => {
    const ranking = computeFinalRanking(bracket(), POOLS);
    expect(ranking.map((entry) => entry.entrantId).slice(2, 4)).toEqual(['zed', 'yan']);
  });

  it('two below the bracket, level on score: the Pool standings part them, not the name', () => {
    const ranking = computeFinalRanking(bracket(), POOLS);
    expect(ranking.map((entry) => entry.entrantId).slice(4)).toEqual(['xia', 'wil']);
  });

  it('an entrant with no Pool place comes after those with one', () => {
    const ranking = computeFinalRanking(bracket(), [...POOLS, poolEntry('ann', 9, null)]);
    expect(ranking.at(-1)?.entrantId).toBe('ann');
  });
});
