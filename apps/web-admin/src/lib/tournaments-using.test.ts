import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { phaseChoices, tournamentsUsing } from './tournaments-using';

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
