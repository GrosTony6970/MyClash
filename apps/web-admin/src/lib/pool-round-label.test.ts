import { describe, expect, it } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { poolWithRound, poolWithTier } from './pool-round-label';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

describe("a Pool's name in a list of several pool rounds", () => {
  it('a Pool of round 2 says its round, in English and in French', () => {
    expect(poolWithRound('Pool 5', 2, en)).toBe('Pool 5 · Round 2');
    expect(poolWithRound('Poule 5', 2, fr)).toBe('Poule 5 · Tour 2');
  });

  // S2 part 3, Task 14: the Pool's name is stored data, so it stays "Pool 7" in French.
  it('a Pool of a round with levels says its level too', () => {
    expect(poolWithRound('Pool 7', 2, en, 'lower')).toBe('Pool 7 · Round 2 · Lower');
    expect(poolWithRound('Pool 7', 2, fr, 'lower')).toBe('Pool 7 · Tour 2 · Niveau inférieur');
    expect(poolWithRound('Pool 5', 2, en, 'upper')).toBe('Pool 5 · Round 2 · Upper');
    expect(poolWithRound('Pool 5', 2, en, null)).toBe('Pool 5 · Round 2');
  });

  it('on a screen that shows the round, the level alone', () => {
    expect(poolWithTier('Pool 7', 'lower', en)).toBe('Pool 7 · Lower');
    expect(poolWithTier('Pool 3', 'upper', fr)).toBe('Pool 3 · Niveau supérieur');
    expect(poolWithTier('Pool 1', null, en)).toBe('Pool 1');
  });

  it('a Pool of round 1, or of before the rounds, keeps its name', () => {
    expect(poolWithRound('Pool 1', 1, en)).toBe('Pool 1');
    expect(poolWithRound('Pool 1', null, en)).toBe('Pool 1');
  });
});
