import { describe, expect, it } from 'vitest';
import { eventHemaRatingsId } from './event-hema-ratings-id';

/**
 * A profile stores a number with no zero in front, and the ratings are looked up by that form. An
 * organiser who types "0990001" on a roster row means the same page.
 */
describe('a HEMA Ratings number typed with a zero in front', () => {
  it.each([
    ['on the roster row', { hema_ratings_id: ' 0990001 ', global_persons: null }],
    ['on the profile', { hema_ratings_id: '', global_persons: { hema_ratings_id: '0990001' } }],
  ])('%s is the number itself', (_where, person) => {
    expect(eventHemaRatingsId(person)).toBe('990001');
  });

  it('a text that is not digits stays as it is', () => {
    expect(eventHemaRatingsId({ hema_ratings_id: '0hA', global_persons: null })).toBe('0hA');
  });
});
