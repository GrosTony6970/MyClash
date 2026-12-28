import { describe, it, expect } from 'vitest';
import { emptySectionMessageKey } from './empty-section-message-key';

describe('emptySectionMessageKey', () => {
  it('returns the generic-empty key when the search is empty', () => {
    expect(emptySectionMessageKey('live', '', false)).toBe('publicApp.home.emptyLive');
    expect(emptySectionMessageKey('upcoming', '', false)).toBe('publicApp.home.emptyUpcoming');
    expect(emptySectionMessageKey('past', '', false)).toBe('publicApp.home.emptyPast');
  });

  it('returns the no-match key when the query is non-empty after trim', () => {
    expect(emptySectionMessageKey('live', 'lyon', true)).toBe('publicApp.home.emptyLiveNoMatch');
    expect(emptySectionMessageKey('upcoming', '  paris  ', true)).toBe(
      'publicApp.home.emptyUpcomingNoMatch',
    );
    expect(emptySectionMessageKey('past', 'a', true)).toBe('publicApp.home.emptyPastNoMatch');
  });

  it('says the filters hide them, never that there are none, when a filter is set', () => {
    for (const section of ['live', 'upcoming', 'past'] as const)
      expect(emptySectionMessageKey(section, ' ', true)).toBe('publicApp.home.emptyFiltered');
  });

  it('treats whitespace-only queries as empty (returns generic key)', () => {
    expect(emptySectionMessageKey('live', '   ', false)).toBe('publicApp.home.emptyLive');
    expect(emptySectionMessageKey('upcoming', '\t\n', false)).toBe('publicApp.home.emptyUpcoming');
  });
});
