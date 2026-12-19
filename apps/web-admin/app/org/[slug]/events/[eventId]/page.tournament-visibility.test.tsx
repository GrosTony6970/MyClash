import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, refused, type OpenedPage } from './archived-page.fixtures';
import EventDetailPage from './page';

/**
 * A Tournament's visibility switch on the Event dashboard (ruling 1059.7, review M7). Marie opened
 * the Lyon Open's page while its Longsword Open was a draft. The switch offers only the move its
 * one rule allows (`statusToggle`: draft ↔ published), and a Publish refused because the
 * Longsword Open started meanwhile is said with its status now, in her language.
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

const EVENT = { id: EVENT_ID, name: 'Lyon Open', slug: 'lyon-open', status: 'published' };

/** The dashboard's reads, with the Longsword Open of `status`. */
function reads(status: string) {
  const tournament = { id: 't-1', slug: 'longsword', name: 'Longsword Open', status };
  return {
    [`/api/v1/events/${EVENT_ID}`]: EVENT,
    [`/api/v1/events/${EVENT_ID}/tournaments`]: [tournament],
    [`/api/v1/events/${EVENT_ID}/dashboard-stats`]: {
      event: { ...EVENT, startDate: null, endDate: null, city: null, country: null, logoUrl: null },
      totals: {
        tournaments: 1,
        registeredFighters: 0,
        waitlistedFighters: 0,
        maxParticipants: null,
        maxWaitlist: null,
        uniqueFighters: 0,
        uniqueReferees: 0,
        clubsRepresented: 0,
      },
      workshops: { workshops: 0, sessions: 0, seatsTaken: 0, seats: 0, waitlisted: 0 },
      tournaments: [
        {
          ...tournament,
          entrantKind: 'individual',
          entrantCount: 0,
          waitlistedCount: 0,
          maxParticipants: 16,
          maxWaitlist: null,
          assignedRefereeCount: 0,
        },
      ],
    },
    [`/api/v1/events/${EVENT_ID}/readiness`]: {
      eventId: EVENT_ID,
      eventStatus: 'published',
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
  };
}

const PUBLISH = 'POST /api/v1/tournaments/t-1/publish';

/** The 409 of a Publish whose Tournament started since the page read it. */
const STARTED = refused({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'This Tournament is running now: it cannot be published from here.',
  code: 'tournament_status_changed',
  details: { status: 'running', to: 'published' },
  validationErrors: null,
});

let page: OpenedPage;
afterEach(() => page.unmount());

const toggle = (label: string) =>
  document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

describe("a Tournament's visibility switch on the Event dashboard", () => {
  it('publishes a draft Tournament through its Publish', async () => {
    page = await openEventPage(<EventDetailPage />, reads('draft'), { [PUBLISH]: {} });
    await act(async () => toggle('Set tournament public').click());
    await page.settle();
    expect(page.writes()).toEqual([PUBLISH]);
  });

  it('offers no switch to a running Tournament', async () => {
    page = await openEventPage(<EventDetailPage />, reads('running'), {});
    expect(toggle('Set tournament to draft').disabled).toBe(true);
    await act(async () => toggle('Set tournament to draft').click());
    await page.settle();
    expect(page.writes()).toEqual([]);
  });

  it.each([
    [
      'en' as const,
      "The Tournament's status is now “Running”: it can no longer be published from here.",
    ],
    [
      'fr' as const,
      "Le statut du tournoi est maintenant « En cours » : il ne peut plus être publié d'ici.",
    ],
  ])('says a Publish refused as the Tournament started, in %s', async (locale, words) => {
    page = await openEventPage(
      <EventDetailPage />,
      reads('draft'),
      { [PUBLISH]: STARTED },
      {
        locale,
      },
    );
    const label = locale === 'en' ? 'Set tournament public' : 'Publier le tournoi';
    await act(async () => toggle(label).click());
    await page.settle();
    expect(page.writes()).toEqual([PUBLISH]);
    expect(document.body.textContent).toContain(words);
  });
});
