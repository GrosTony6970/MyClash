import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { pageFormat, phaseChoices, tournamentsUsing } from './tournaments-using';

/** The pickers of the phase pages offer the Tournaments whose format uses the phase (S3). */
const ROWS = [
  { id: 'none', format_json: null },
  { id: 'swiss', format_json: withCard(DEFAULT_FORMAT, 'swiss-single') },
  { id: 'pools-only', format_json: withCard(DEFAULT_FORMAT, 'pools-only') },
  { id: 'bracket-only', format_json: withCard(DEFAULT_FORMAT, 'bracket-only') },
];
const ids = (phase: 'pools' | 'swiss' | 'bracket') =>
  tournamentsUsing(ROWS, phase).map((r) => r.id);

// Ruling 67: a link to a Tournament without the page's phase opens it, and the page says so.
describe('phaseChoices', () => {
  it('adds the linked Tournament when its format lacks the phase, and calls it outside', () => {
    const choices = phaseChoices(ROWS, 'swiss', 'none');
    expect(choices.ids).toEqual(['swiss', 'none']);
    expect(choices.usable.map((r) => r.id)).toEqual(['swiss']);
    expect(choices.outside('none')).toBe(true);
    expect(choices.outside('swiss')).toBe(false);
  });

  it('adds nothing for a link to a Tournament with the phase, or to none of the Event', () => {
    expect(phaseChoices(ROWS, 'swiss', 'swiss').ids).toEqual(['swiss']);
    expect(phaseChoices(ROWS, 'swiss', 'elsewhere').ids).toEqual(['swiss']);
    expect(phaseChoices(ROWS, 'swiss', null).ids).toEqual(['swiss']);
  });
});

describe('tournamentsUsing', () => {
  it('Pools: every format with Pools, a stored none too (Pools, then single elimination)', () => {
    expect(ids('pools')).toEqual(['none', 'pools-only']);
  });

  it('Swiss: the Swiss start alone', () => {
    expect(ids('swiss')).toEqual(['swiss']);
  });

  it('Bracket: every format with an ending', () => {
    expect(ids('bracket')).toEqual(['none', 'swiss', 'bracket-only']);
  });
});

// Ruling 69: one damaged stored format fails its own Tournament, never the picker.
describe('a Tournament whose stored format is damaged', () => {
  const WITH_DAMAGED = [...ROWS, { id: 'broken', name: 'Sabre', format_json: { poolRounds: 9 } }];

  it('stays in every picker, outside, its name given; the others read as before', () => {
    for (const phase of ['pools', 'swiss', 'bracket'] as const) {
      const choices = phaseChoices(WITH_DAMAGED, phase, null);
      expect(choices.ids).toContain('broken');
      expect(choices.outside('broken')).toBe(true);
      expect(choices.damaged('broken')).toBe('Sabre');
      expect(choices.damaged('none')).toBeNull();
    }
    expect(phaseChoices(WITH_DAMAGED, 'swiss', null).outside('swiss')).toBe(false);
  });

  it('its page reads the default format, only to fill what it shows', () => {
    expect(pageFormat({ poolRounds: 9 })).toBe(DEFAULT_FORMAT);
    expect(pageFormat(withCard(DEFAULT_FORMAT, 'pools-only')).ending).toBe('none');
  });
});
