import { describe, expect, it } from 'vitest';
import { messages } from '@myclash/i18n/public';
import { createTranslator } from '@myclash/i18n/runtime';
import { matchKindHash, matchKindLabel } from './match-kind';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);
const round = (roundToken: string | null) => ({
  matchKind: 'bracket',
  roundToken,
  swissRound: null,
});

/** A French referee read "Tableau de 16" for a bout of the round of 16. */
describe('matchKindLabel', () => {
  it('names a round of a bracket by its fraction of the final in French', () => {
    expect(matchKindLabel(fr, round('R16'))).toBe('Huitième de finale');
    expect(matchKindLabel(fr, round('R32'))).toBe('Seizième de finale');
    expect(matchKindLabel(en, round('R64'))).toBe('Round of 64');
  });

  it('names the three finals of a double elimination apart, and a losers round', () => {
    expect(matchKindLabel(en, round('WBF'))).toBe('Winners Final');
    expect(matchKindLabel(en, round('GF'))).toBe('Grand Final');
    expect(matchKindLabel(en, round('GFR'))).toBe('Grand Final Reset');
    expect(matchKindLabel(en, round('LB2'))).toBe('Losers Round 2');
  });

  it('names a Pool and a Swiss round', () => {
    expect(matchKindLabel(en, { matchKind: 'pool', roundToken: null, swissRound: null })).toBe(
      'Pool',
    );
    expect(matchKindLabel(en, { matchKind: 'swiss', roundToken: null, swissRound: 3 })).toContain(
      '3',
    );
  });

  it('opens the Bracket tab for every round of a bracket', () => {
    expect(matchKindHash('bracket')).toBe('#bracket');
  });
});
