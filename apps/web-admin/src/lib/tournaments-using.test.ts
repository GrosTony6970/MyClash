import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { tournamentsUsing } from './tournaments-using';

/** The pickers of the phase pages offer the Tournaments whose format uses the phase (S3). */
const ROWS = [
  { id: 'none', format_json: null },
  { id: 'swiss', format_json: withCard(DEFAULT_FORMAT, 'swiss-single') },
  { id: 'pools-only', format_json: withCard(DEFAULT_FORMAT, 'pools-only') },
  { id: 'bracket-only', format_json: withCard(DEFAULT_FORMAT, 'bracket-only') },
];
const ids = (phase: 'pools' | 'swiss' | 'bracket') =>
  tournamentsUsing(ROWS, phase).map((r) => r.id);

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
