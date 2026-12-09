/**
 * The one mapper of each stored row a judge reads (slice 7a): the Teams list and the members check
 * both read through them.
 */
import { describe, expect, it } from 'vitest';
import { acceptanceOf, frozenRatingOf } from './stored-rows';

describe('frozenRatingOf', () => {
  it('reads a numeric rating PostgREST answers as a string, and keeps null as unrated', () => {
    const row = { person_id: 'p-anna', weapon: 'longsword' };
    expect(frozenRatingOf({ ...row, rating: '1490.5' })).toEqual({
      personId: 'p-anna',
      weapon: 'longsword',
      rating: 1490.5,
    });
    expect(frozenRatingOf({ ...row, rating: 1500 }).rating).toBe(1500);
    expect(frozenRatingOf({ ...row, rating: null }).rating).toBeNull();
  });
});

describe('acceptanceOf', () => {
  it('reads the kind, the status accepted and both keys', () => {
    expect(
      acceptanceOf({ kind: 'club_same', status: 'missing', roster_key: 'r', rule_key: 'k' }),
    ).toEqual({ kind: 'club_same', status: 'missing', rosterKey: 'r', ruleKey: 'k' });
  });
});
