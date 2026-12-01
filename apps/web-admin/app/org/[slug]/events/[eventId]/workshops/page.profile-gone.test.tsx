import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { openEventPage, refused, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * "Link" on a Workshop roster, to a fighter profile erased or merged since the search: the page says to
 * pick again, in the organiser's language (ruling 1272), and the search stays open.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/workshops',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
// The board is another tab of the page; stubbed so its imports stay out of this test.
vi.mock('./WorkshopScheduleBoard', () => ({ WorkshopScheduleBoard: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const SESSION = {
  id: 's-1',
  startsAt: null,
  endsAt: null,
  locationLabel: null,
  venueId: null,
  areaId: null,
  venue: null,
  area: null,
  capacity: 2,
  confirmedCount: 1,
  status: 'scheduled',
};
const READS: Record<string, unknown> = {
  '/api/v1/events/ev1': {
    id: 'ev1',
    status: 'running',
    start_date: '2026-05-01',
    end_date: null,
    timezone: 'Europe/Paris',
  },
  '/api/v1/weapons?active=true': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/organizations/slug/org': { id: 'org-1' },
  '/api/v1/organizations/org-1/venues': [],
  '/api/v1/events/ev1/workshop-breaks': [],
  '/api/v1/events/ev1/workshops': [
    {
      id: 'w-1',
      slug: 'saturday',
      title: 'Saturday longsword',
      category: null,
      level: null,
      weapon: null,
      language: 'en',
      capacity: 2,
      durationMinutes: 60,
      status: 'published',
      color: null,
      coverImageUrl: null,
      venueId: null,
      venue: null,
      instructors: [],
      sessions: [SESSION],
    },
  ],
  '/api/v1/workshop-sessions/s-1/roster': [
    {
      id: 'e-1',
      status: 'confirmed',
      waitlistPosition: null,
      enrolledAt: '2026-05-01T08:00:00+00:00',
      personId: 'zoe-row',
      global_person_id: null,
      guest: false,
      persons: { id: 'zoe-row', givenName: 'Zoe', familyName: 'Roux', clubs: null },
    },
  ],
  '/api/v1/global-persons?q=zoe': [{ id: 'gp-9', display_name: 'Zoe Roux' }],
};
const LINK = 'PATCH /api/v1/global-persons/gp-9/link-workshop-enrollment';
const GONE = refused({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'The English of the API.',
  validationErrors: null,
  code: PROFILE_NOT_LIVE_CODE,
  details: null,
});

let page: OpenedPage;
afterEach(() => page.unmount());

async function press(label: string) {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  await act(async () => button!.click());
  await page.settle();
}

it.each(['en', 'fr'] as const)('says to pick again (%s)', async (locale) => {
  const t = createTranslator(getMessages(locale));
  page = await openEventPage(<WorkshopsAdminPage />, READS, { [LINK]: GONE }, { locale });
  await press(t('organizer.workshopsPage.roster'));
  await press(t('organizer.workshopsPage.link'));
  const search = document.body.querySelector<HTMLInputElement>('[role="dialog"] input')!;
  await act(async () => type(search, 'zoe'));
  // The search waits a quarter of a second after the last key.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await press('Zoe Roux');

  expect(page.writes()).toEqual([LINK]);
  const text = document.body.textContent ?? '';
  expect(text).toContain(t('admin.common.profileNotLive'));
  expect(text).not.toContain('The English of the API.');
  expect(document.body.querySelector('[role="dialog"] input')).toBe(search);
});
