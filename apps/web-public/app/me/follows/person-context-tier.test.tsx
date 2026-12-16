import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { PersonContextDetails } from './PersonContextDetails';
import type { PersonContext } from './personContext';

/**
 * A followed Fighter in Pool 7, round 2's Lower Pool (S2 part 3, Task 14): her card names the
 * Pool's level. The Pool's name is stored data.
 */
vi.mock('next/link', () => ({ default: ({ children }: { children: unknown }) => children }));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: 'en', t: createTranslator(messages.en) }),
}));

const CTX: PersonContext = {
  globalPersonId: 'gp-1',
  slug: 'alex',
  displayName: 'Alex',
  clubName: null,
  photoUrl: null,
  countryCode: null,
  license: null,
  isFollowing: true,
  event: null,
  tournament: { id: 't-1', name: 'Longsword Open', slug: 'longsword-open', weapon: null },
  poolName: 'Pool 7',
  rank: null,
  finalRank: null,
  lastResult: null,
  currentMatch: null,
  nextMatch: null,
};

const draw = (ctx: PersonContext) =>
  renderToStaticMarkup(createElement(PersonContextDetails, { ctx }));

describe("a followed Fighter's Pool in a round with levels", () => {
  it('names the level beside the Pool', () => {
    expect(draw({ ...CTX, poolTier: 'lower' })).toContain('Pool 7 · Lower');
  });

  it('a Pool with no level, or a copy of before the levels, keeps its name', () => {
    expect(draw(CTX)).toContain('Pool 7');
    expect(draw(CTX)).not.toContain('Lower');
  });
});
