import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import TournamentsPage from './page';

/**
 * The Tournaments list's "Venue(s)" column, one venue per pool round (0314): round 1 in Hall A,
 * round 2 in Hall B. Before, the list kept one Pools venue, the last row the database answered.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/tournaments',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('./_components/AttachToLeaguePanel', () => ({ AttachToLeaguePanel: () => null }));

let page: OpenedPage;
afterEach(() => page.unmount());

const hall = (id: string, name: string) => ({ id, name });
const listing = (phaseVenues: object) => ({
  [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'running' },
  [`/api/v1/events/${EVENT_ID}/tournaments`]: [
    { id: 't-1', slug: 'longsword', name: 'Longsword', status: 'draft', phaseVenues },
  ],
});
const venueCell = () =>
  [...document.body.querySelectorAll('td')].find((td) => td.textContent?.includes('Hall'))
    ?.textContent;

describe('the Venue(s) column', () => {
  it('names each pool round with its venue, then the bracket', async () => {
    page = await openEventPage(
      <TournamentsPage />,
      listing({
        pools: [
          { round: 1, venue: hall('v-a', 'Hall A') },
          { round: 2, venue: hall('v-b', 'Hall B') },
        ],
        swiss: null,
        bracket: hall('v-a', 'Hall A'),
      }),
    );
    expect(venueCell()).toBe('Pools, round 1: Hall APools, round 2: Hall BBracket: Hall A');
  });

  it('one pool round: "Pools", as before', async () => {
    page = await openEventPage(
      <TournamentsPage />,
      listing({ pools: [{ round: 1, venue: hall('v-a', 'Hall A') }], swiss: null, bracket: null }),
    );
    expect(venueCell()).toBe('Pools: Hall A');
  });
});
