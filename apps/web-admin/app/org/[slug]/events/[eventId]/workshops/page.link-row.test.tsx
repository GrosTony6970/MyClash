import { act, type ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * "Link" on a Workshop roster is a search box in the row of one person. The organiser searches for
 * Alice in her row, then presses Link in Bob's row: the box of Bob opened with Alice's name and
 * Alice's profile under it, and one click tied the profile of Alice to the booking of Bob.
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
vi.mock('./WorkshopScheduleBoard', () => ({ WorkshopScheduleBoard: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const booking = (id: string, givenName: string) => ({
  id,
  status: 'confirmed',
  waitlistPosition: null,
  enrolledAt: '2026-05-01T08:00:00+00:00',
  personId: `${id}-row`,
  global_person_id: null,
  guest: false,
  persons: { id: `${id}-row`, givenName, familyName: 'Roux', clubs: null },
});
const SEARCH = '/api/v1/global-persons?q=alice';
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
      sessions: [
        {
          id: 's-1',
          startsAt: null,
          endsAt: null,
          locationLabel: null,
          venueId: null,
          areaId: null,
          venue: null,
          area: null,
          capacity: 2,
          confirmedCount: 2,
          status: 'scheduled',
        },
      ],
    },
  ],
  '/api/v1/workshop-sessions/s-1/roster': [booking('e-alice', 'Alice'), booking('e-bob', 'Bob')],
  [SEARCH]: [{ id: 'gp-alice', display_name: 'Alice of Lyon' }],
};

let page: OpenedPage;
afterEach(() => page.unmount());

const buttons = (label: string) =>
  [...document.body.querySelectorAll('button')].filter((b) => b.textContent === label);
async function press(label: string) {
  await act(async () => buttons(label)[0]!.click());
  await page.settle();
}
const box = () => document.body.querySelector<HTMLInputElement>('[role="dialog"] [type="search"]')!;
const waitForSearch = () =>
  // The search waits a quarter of a second after the last key.
  act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

async function searchAlice() {
  await press('Roster');
  await press('Link');
  await act(async () => type(box(), 'alice'));
  await waitForSearch();
}

it('opens the search of another row empty', async () => {
  page = await openEventPage(<WorkshopsAdminPage />, READS);
  await searchAlice();
  expect(buttons('Alice of Lyon')).toHaveLength(1);

  // The row of Alice is open: the one Link button left is that of Bob.
  await press('Link');
  expect(box().value).toBe('');
  expect(buttons('Alice of Lyon')).toHaveLength(0);
});

it('drops an answer that comes after the row changed', async () => {
  let land = () => {};
  const late = new Promise((resolve) => (land = () => resolve(READS[SEARCH])));
  page = await openEventPage(<WorkshopsAdminPage />, { ...READS, [SEARCH]: () => late });
  await searchAlice();
  expect(vi.mocked(apiRequest).mock.calls.some(([, path]) => path === SEARCH)).toBe(true);
  await press('Link');
  await act(async () => land());
  await page.settle();
  expect(box().value).toBe('');
  expect(buttons('Alice of Lyon')).toHaveLength(0);
});
