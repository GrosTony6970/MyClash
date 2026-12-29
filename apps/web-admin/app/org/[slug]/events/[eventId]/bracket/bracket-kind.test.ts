import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import {
  bracketWords,
  offeredStrategies,
  offeredValue,
  slotOverrideBody,
  strategyLabelKey,
} from './bracket-kind';

describe('what the bracket dialogs offer and send for the format', () => {
  const swiss = withCard(DEFAULT_FORMAT, 'swiss-single');

  it('offers "Seed from Swiss" when the format starts with Swiss, and only then (S3)', () => {
    expect(offeredStrategies(swiss)).toContain('by-swiss-rank');
    expect(offeredStrategies(DEFAULT_FORMAT)).not.toContain('by-swiss-rank');
    expect(offeredStrategies({ ...swiss, start: 'pools-swiss' })).toContain('by-swiss-rank');
    const en = createTranslator(getMessages('en'));
    const fr = createTranslator(getMessages('fr'));
    expect(en(strategyLabelKey('individual', 'by-swiss-rank'))).toBe(
      'By Swiss rank (requires a finished Swiss phase)',
    );
    expect(fr(strategyLabelKey('individual', 'by-swiss-rank'))).toBe(
      'Par classement du système suisse (phase de système suisse terminée requise)',
    );
  });

  it('starts from the Swiss standings after Swiss rounds, and from the standard order else', () => {
    expect(offeredValue(null, offeredStrategies(swiss))).toBe('by-swiss-rank');
    expect(offeredValue(null, offeredStrategies({ ...swiss, start: 'pools-swiss' }))).toBe(
      'by-swiss-rank',
    );
    expect(offeredValue(null, offeredStrategies(DEFAULT_FORMAT))).toBe('snake');
    // "(recommended)" is said of the first choice only.
    const en = createTranslator(getMessages('en'));
    const words = (format: typeof swiss) =>
      en(strategyLabelKey('individual', 'snake', offeredStrategies(format)));
    expect(words(swiss)).not.toContain('recommended');
    expect(words(DEFAULT_FORMAT)).toContain('recommended');
  });

  it('sends a hidden pick as the first offered value', () => {
    // "Seed from Swiss" picked on another Tournament stays in the page's state.
    expect(offeredValue('by-swiss-rank', offeredStrategies(DEFAULT_FORMAT))).toBe('snake');
  });

  it('keeps an offered pick', () => {
    expect(offeredValue('by-swiss-rank', offeredStrategies(swiss))).toBe('by-swiss-rank');
    // A team is rated by its named seat-holders (ruling 1109).
    expect(offeredValue('by-rating', offeredStrategies(DEFAULT_FORMAT))).toBe('by-rating');
  });
});

describe('the words that count the entrants of a bracket', () => {
  const en = createTranslator(getMessages('en'));
  const fr = createTranslator(getMessages('fr'));

  it('a team bracket counts teams and is re-created from the teams', () => {
    const words = bracketWords('team');
    expect(en(words.configCount)).toBe('Teams');
    expect(fr(words.configCount)).toBe('Équipes');
    expect(en(words.deleteConfirmHint)).toBe(
      "You can re-create the bracket later from the tournament's teams.",
    );
    expect(fr(words.deleteConfirmHint)).toBe(
      'Vous pourrez recréer le tableau plus tard à partir des équipes du tournoi.',
    );
    expect(en(words.emptyBody)).toContain("the matchups for the tournament's teams.");
    expect(fr(words.emptyBody)).toContain('les rencontres des équipes du tournoi.');
  });

  it('an individual bracket counts fighters', () => {
    const words = bracketWords('individual');
    expect(en(words.configCount)).toBe('Fighters');
    expect(en(words.deleteConfirmHint)).toBe(
      'You can re-create the bracket later from the registered fighters.',
    );
    expect(en(words.emptyBody)).toContain('the matchups for the registered fighters.');
  });
});

describe('slotOverrideBody', () => {
  it('names a team side by its team, and only the changed sides', () => {
    expect(slotOverrideBody('team', 'tm1', undefined)).toEqual({ teamAId: 'tm1' });
    expect(slotOverrideBody('team', undefined, null)).toEqual({ teamBId: null });
  });

  it('names a Fighter side by its Registration', () => {
    expect(slotOverrideBody('individual', 'r1', 'r2')).toEqual({
      registrationAId: 'r1',
      registrationBId: 'r2',
    });
  });
});
