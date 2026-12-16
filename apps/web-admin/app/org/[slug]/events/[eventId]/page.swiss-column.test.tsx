import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type OpenedPage } from './archived-page.fixtures';
import EventDetailPage from './page';

/**
 * Ruling 82: Marie's Event runs Pools and brackets only. Its overview table shows no SWISS column:
 * a column of dashes says nothing. An Event with a Swiss Tournament shows it, and so does one
 * whose formats are not known yet (no Tournament, or the list not read).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1',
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
// Their own reads are not this test's subject.
vi.mock('./_components/EventLogoCard', () => ({ EventLogoCard: () => null }));
vi.mock('./_components/ReadinessPanel', () => ({
  ReadinessChip: () => null,
  ReadinessPanel: () => null,
}));
vi.mock('./TournamentQueryPanel', () => ({ TournamentQueryPanel: () => null }));

const EVENT = { id: EVENT_ID, name: 'Open 2026', slug: 'open-2026', status: 'running' };
const TOURNAMENT = { id: 't-1', slug: 'longsword', name: 'Longsword', status: 'running' };
const reads = (phaseUses: unknown, tournaments: unknown[] = [TOURNAMENT]) => ({
  // The Event as the org's Event list carries it: its `phaseUses` (S3).
  [`/api/v1/events/${EVENT_ID}`]: { ...EVENT, phaseUses },
  [`/api/v1/events/${EVENT_ID}/tournaments`]: tournaments,
  [`/api/v1/events/${EVENT_ID}/dashboard-stats`]: {
    event: { ...EVENT, startDate: null, endDate: null, city: null, country: null, logoUrl: null },
    totals: {
      tournaments: tournaments.length,
      registeredFighters: 0,
      waitlistedFighters: 0,
      maxParticipants: null,
      maxWaitlist: null,
      uniqueFighters: 0,
      uniqueReferees: 0,
      clubsRepresented: 0,
    },
    tournaments: tournaments.map((t) => ({
      ...(t as object),
      entrantKind: 'individual',
      entrantCount: 7,
      waitlistedCount: 0,
      maxParticipants: 16,
      maxWaitlist: null,
      assignedRefereeCount: 0,
    })),
  },
  [`/api/v1/events/${EVENT_ID}/readiness`]: {
    eventId: EVENT_ID,
    eventStatus: 'running',
    tournaments: [],
    checks: [],
    worst: 'ok',
    counts: { ok: 0, warn: 0, critical: 0, info: 0 },
  },
  '/api/v1/organizations/org-1/ai-settings': null,
  [`/api/v1/events/${EVENT_ID}/ai-usage`]: {
    totalSpendEur: 0,
    cap: null,
    remainingEur: null,
    callCount: 0,
  },
});

let page: OpenedPage;
afterEach(() => page.unmount());

const headers = () => [...document.body.querySelectorAll('th')].map((th) => th.textContent);
const NO_SWISS = { pools: true, swiss: false, bracket: true };

describe("the Event overview's SWISS column (ruling 82)", () => {
  it('is hidden when no Tournament uses Swiss', async () => {
    page = await openEventPage(<EventDetailPage />, reads(NO_SWISS));
    expect(headers()).toContain('Pools');
    expect(headers()).not.toContain('Swiss');
  });

  it('is shown when a Tournament uses Swiss', async () => {
    page = await openEventPage(<EventDetailPage />, reads({ ...NO_SWISS, swiss: true }));
    expect(headers()).toContain('Swiss');
  });

  it('is shown when the formats are not known: nothing to hide by', async () => {
    page = await openEventPage(<EventDetailPage />, reads(null));
    expect(headers()).toContain('Swiss');
  });

  it('the empty row spans the columns shown', async () => {
    page = await openEventPage(<EventDetailPage />, reads(NO_SWISS, []));
    expect(document.body.querySelector('td[colspan]')?.getAttribute('colspan')).toBe('10');
  });
});
