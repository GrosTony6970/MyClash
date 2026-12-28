import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * The Event was moved from 2 May to 3-4 May 2025, and "Saturday longsword" still has its session on
 * 2 May. No tab of the board shows that day, and the session was not in the drawer either: the
 * organiser saw a Workshop with one session and nowhere to find it. The drawer lists it with its
 * date; a press opens its roster, and a drag moves it onto the day shown.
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
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const READS: Record<string, unknown> = {
  '/api/v1/events/ev1': {
    id: 'ev1',
    status: 'running',
    start_date: '2025-05-03',
    end_date: '2025-05-04',
    timezone: 'Europe/Paris',
  },
  '/api/v1/weapons?active=true': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/organizations/slug/org': { id: 'org-1' },
  '/api/v1/organizations/org-1/venues': [
    { id: 'v-1', name: 'Hall', hosts_workshop: true, venue_areas: null },
  ],
  '/api/v1/events/ev1/workshops': [
    {
      id: 'w-1',
      slug: 'w-1',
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
          startsAt: '2025-05-02T08:00:00+00:00',
          endsAt: '2025-05-02T09:00:00+00:00',
          locationLabel: null,
          venueId: 'v-1',
          areaId: null,
          venue: { id: 'v-1', name: 'Hall' },
          area: null,
          capacity: 2,
          confirmedCount: 0,
          status: 'scheduled',
        },
      ],
    },
  ],
  '/api/v1/workshops/w-1': { descriptionMd: null },
  '/api/v1/events/ev1/workshop-breaks': [],
  '/api/v1/events/ev1/workshop-instructor-busy': { busy: [] },
  '/api/v1/workshop-sessions/s-1/roster': [],
};

let page: OpenedPage;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined });
});
afterEach(() => page.unmount());

const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
};
/** The session in the drawer of the board. */
const listed = async () => {
  page = await openEventPage(<WorkshopsAdminPage />, READS, {
    'PATCH /api/v1/workshop-sessions/s-1': {},
  });
  await press('Workshop schedule');
  const items = [...document.querySelectorAll<HTMLElement>('main aside [draggable]')];
  return items.find((item) => item.textContent?.startsWith('Session to place'));
};

it('lists it in the drawer with its date', async () => {
  expect((await listed())?.textContent).toBe('Session to place: Fri 02 May, 10:00');
});

it('opens its roster by a press, or by Enter', async () => {
  const session = (await listed())!;
  await act(async () => session.click());
  await page.settle();
  const roster = () => document.querySelector('[role="dialog"]')?.textContent;
  expect(roster()).toContain('Session roster');

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  });
  expect(roster()).toBeUndefined();
  await act(async () => {
    session.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  await page.settle();
  expect(roster()).toContain('Session roster');
});

it('moves onto the day shown by a drag from the drawer', async () => {
  const session = (await listed())!;
  const data: Record<string, string> = {};
  const dataTransfer = {
    setData: (key: string, value: string) => void (data[key] = value),
    getData: (key: string) => data[key] ?? '',
  };
  const column = document.querySelector('main .relative.border-r')!;
  for (const [name, target] of [
    ['dragstart', session],
    ['drop', column],
  ] as const) {
    const event = new MouseEvent(name, { bubbles: true, cancelable: true, clientY: 0 });
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
    act(() => void target.dispatchEvent(event));
  }
  await page.settle();
  expect(page.writes()).toEqual(['PATCH /api/v1/workshop-sessions/s-1']);
  const saved = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'PATCH');
  // The first row of the board, 08:00 in Paris on day 1, and the hour it lasts.
  expect(saved?.[2]?.body).toStrictEqual({
    startTime: '2025-05-03T06:00:00.000Z',
    endTime: '2025-05-03T07:00:00.000Z',
    venueId: 'v-1',
    areaId: null,
  });
});

it('shows its day in the form of its Workshop', async () => {
  await listed();
  await press('Workshop list');
  await press('Edit');
  const day = document.querySelector<HTMLSelectElement>('[role="dialog"] [aria-label^="Day"]')!;
  expect(day.value).toBe('2025-05-02');
  expect(day.selectedOptions[0]?.textContent).toBe('Fri 02 May');
});
