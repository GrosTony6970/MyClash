import { EVENT_SLUG_MAX } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import { eventSlugCandidates } from './event-slug-free';

const NUMBERED = (slug: string) => [2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${slug}-${n}`);

/** The one rule of a suggestion for a taken address (ruling 1052). */
describe('eventSlugCandidates', () => {
  it('tries the club’s own address first, then the numbers 2 to 9', () => {
    expect(eventSlugCandidates('open-2027', 'lyon-hema')).toEqual([
      'open-2027-lyon-hema',
      ...NUMBERED('open-2027'),
    ]);
  });

  it('tries the numbers alone when there is no club address', () => {
    expect(eventSlugCandidates('open-2027', null)).toEqual(NUMBERED('open-2027'));
  });

  it('keeps every candidate within the cap', () => {
    const candidates = eventSlugCandidates('a'.repeat(EVENT_SLUG_MAX), 'lyon-hema');
    for (const candidate of candidates)
      expect(candidate.length).toBeLessThanOrEqual(EVENT_SLUG_MAX);
    expect(candidates[0]?.endsWith('-lyon-hema')).toBe(true);
  });

  it('names each candidate once', () => {
    expect(eventSlugCandidates('open', '2')).toEqual(NUMBERED('open'));
  });
});
