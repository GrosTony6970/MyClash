import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  openEventPage,
  type OpenedPage,
} from '../../../../org/[slug]/events/[eventId]/archived-page.fixtures';
import { LeagueFreshnessBadge } from './LeagueFreshnessBadge';

/**
 * The Longsword was counted today, and the Rapier of another Event never was. The badge said "Up to
 * date". It names the Rapier now, in words that hold for a Tournament that changed too.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin/leagues/L1/edit',
  useSearchParams: () => new URLSearchParams(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());

describe('the badge of a League that misses a Tournament', () => {
  it.each([
    ['en', 'Out of date', 'To recompute: Rapier'],
    ['fr', 'Périmé', 'À recalculer : Rapier'],
  ] as const)('names it, in %s', async (locale, state, names) => {
    page = await openEventPage(
      <LeagueFreshnessBadge leagueId="L1" refreshToken={0} />,
      {
        '/api/v1/admin/leagues/L1/freshness': {
          ...{ state: 'stale', computedAt: '2026-08-01T12:00:00Z' },
          ...{ staleTournamentNames: ['Rapier'], settingsChanged: false },
        },
      },
      {},
      { locale },
    );
    expect(document.body.textContent).toContain(state);
    expect(document.body.textContent).toContain(names);
    expect(document.body.textContent).not.toMatch(/settings|réglages/);
  });

  it.each([
    ['en', 'Out of date', 'The scoring settings changed since the last recompute.'],
    ['fr', 'Périmé', 'Les réglages de score ont changé depuis le dernier recalcul.'],
  ] as const)('says the settings changed, and names no Tournament, in %s', async (...row) => {
    const [locale, state, words] = row;
    page = await openEventPage(
      <LeagueFreshnessBadge leagueId="L1" refreshToken={0} />,
      {
        '/api/v1/admin/leagues/L1/freshness': {
          ...{ state: 'stale', computedAt: '2026-08-01T12:00:00Z' },
          ...{ staleTournamentNames: [], settingsChanged: true },
        },
      },
      {},
      { locale },
    );
    expect(document.body.textContent).toContain(state);
    expect(document.body.textContent).toContain(words);
    expect(document.body.textContent).not.toMatch(/To recompute|À recalculer/);
  });
});
