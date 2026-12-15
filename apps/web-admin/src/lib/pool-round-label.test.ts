import { describe, expect, it } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { poolWithRound } from './pool-round-label';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

describe("a Pool's name in a list of several pool rounds", () => {
  it('a Pool of round 2 says its round, in English and in French', () => {
    expect(poolWithRound('Pool 5', 2, en)).toBe('Pool 5 · Round 2');
    expect(poolWithRound('Poule 5', 2, fr)).toBe('Poule 5 · Tour 2');
  });

  it('a Pool of round 1, or of before the rounds, keeps its name', () => {
    expect(poolWithRound('Pool 1', 1, en)).toBe('Pool 1');
    expect(poolWithRound('Pool 1', null, en)).toBe('Pool 1');
  });
});
