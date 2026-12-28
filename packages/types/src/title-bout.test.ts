import { describe, expect, it } from 'vitest';
import { computeFinalRanking } from './final-ranking';
import { mk } from './final-ranking-test-helpers';
import { titleBout } from './title-bout';

/**
 * Four Fighters, double elimination, "Grand final reset" on. Ana wins the winners' final. Ben comes back
 * through the losers' side and wins the grand final: one more bout is owed, and both pages showed him as
 * gold.
 */
const SHAPE = { wbRounds: 2, lbRounds: 2 };
const [GRAND_FINAL, RESET] = [5, 6];
const upTo = (winner: 'ana' | 'ben') => [
  mk(1, 1, 'ana', 5, 'cleo', 3),
  mk(1, 2, 'ben', 5, 'dan', 3),
  mk(2, 1, 'ana', 5, 'ben', 3),
  mk(3, 1, 'cleo', 5, 'dan', 3),
  mk(4, 1, 'ben', 5, 'cleo', 3),
  winner === 'ana'
    ? mk(GRAND_FINAL, 1, 'ana', 5, 'ben', 3)
    : mk(GRAND_FINAL, 1, 'ana', 3, 'ben', 5),
];
const reset = (status: string, over: object = {}) => ({
  ...mk(RESET, 1, 'ana', 5, 'ben', 3),
  status,
  winnerSideId: null,
  ...over,
});
const roundOf = (slots: ReturnType<typeof upTo>) => titleBout(slots, SHAPE)?.round ?? null;
const champion = (slots: ReturnType<typeof upTo>) =>
  computeFinalRanking(slots, [], null, { phaseType: 'double_elim', ...SHAPE })[0]?.entrantId;

describe('titleBout', () => {
  it.each(['scheduled', 'running', 'paused'])('is none while the reset owed is %s', (status) => {
    const slots = [...upTo('ben'), reset(status)];
    expect(roundOf(slots)).toBeNull();
    expect(champion(slots)).toBeUndefined();
  });

  it('is the reset once it is over', () => {
    const slots = [...upTo('ben'), reset('completed', { winnerSideId: 'ana' })];
    expect(roundOf(slots)).toBe(RESET);
    expect(champion(slots)).toBe('ana');
  });

  it("is the grand final when the winners' side won it: no reset is owed", () => {
    const slots = [...upTo('ana'), reset('scheduled', { red: null, blue: null })];
    expect(roundOf(slots)).toBe(GRAND_FINAL);
    expect(champion(slots)).toBe('ana');
  });

  it('is the grand final when a Fighter put in the place of the unbeaten one wins it', () => {
    // Ana won the winners' final and went home hurt: the organiser put Eve in her place.
    const slots = [...upTo('ana').slice(0, -1), mk(GRAND_FINAL, 1, 'eve', 5, 'ben', 3)];
    const withReset = [...slots, reset('scheduled', { red: null, blue: null })];
    expect(roundOf(withReset)).toBe(GRAND_FINAL);
    expect(champion(withReset)).toBe('eve');
  });

  it('is the grand final with the option off, whoever won it', () => {
    expect(roundOf(upTo('ben'))).toBe(GRAND_FINAL);
    expect(champion(upTo('ben'))).toBe('ben');
  });
});
