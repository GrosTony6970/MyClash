import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * "Dagger" starts at 07:00 in the Hall. The board opened at 08:00, so the card was drawn at 08:00 and
 * said 08:00; dragging its bottom edge then saved a start of 08:00, and its people were told it moved.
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

const workshop = (startsAt: string, endsAt: string, venueId: string | null) => ({
  id: 'w-1',
  slug: 'w-1',
  title: 'Dagger',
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
      startsAt,
      endsAt,
      locationLabel: null,
      venueId,
      areaId: null,
      venue: { id: 'v-1', name: 'Hall' },
      area: null,
      capacity: 2,
      confirmedCount: 0,
      status: 'scheduled',
    },
  ],
});

const reads = (
  startsAt: string,
  endsAt: string,
  venueId: string | null,
): Record<string, unknown> => ({
  '/api/v1/events/ev1': {
    id: 'ev1',
    status: 'running',
    start_date: '2025-05-03',
    end_date: '2025-05-03',
    timezone: 'Europe/Paris',
  },
  '/api/v1/weapons?active=true': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/organizations/slug/org': { id: 'org-1' },
  '/api/v1/organizations/org-1/venues': [
    { id: 'v-1', name: 'Hall', hosts_workshop: true, venue_areas: null },
  ],
  '/api/v1/events/ev1/workshops': [workshop(startsAt, endsAt, venueId)],
  '/api/v1/workshops/w-1': { descriptionMd: null },
  '/api/v1/events/ev1/workshop-breaks': [],
  '/api/v1/events/ev1/workshop-instructor-busy': { busy: [] },
});

let page: OpenedPage;
let pickedHours: string | null = null;
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key === 'myclash.workshops.grid' ? pickedHours : null),
    setItem: (key: string, value: string) => {
      if (key === 'myclash.workshops.grid') pickedHours = value;
    },
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-05-03T04:00:00Z'));
});
afterEach(() => {
  page.unmount();
  pickedHours = null;
  vi.useRealTimers();
});

async function openBoard(startsAt: string, endsAt: string, venueId: string | null = 'v-1') {
  page = await openEventPage(<WorkshopsAdminPage />, reads(startsAt, endsAt, venueId), {
    'PATCH /api/v1/workshop-sessions/s-1': {},
  });
  const tab = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Workshop schedule',
  )!;
  await act(async () => tab.click());
  await page.settle();
  const card = document.body.querySelector('main [draggable][role="button"]')!;
  const select = (label: string) =>
    [...document.body.querySelectorAll('select')].find((s) =>
      s.closest('label')?.textContent?.startsWith(label),
    )!;
  return { card, start: select('Start'), end: select('End') };
}

describe('a Workshop session that starts before the board does', () => {
  it('is drawn at its own hour, and a resize leaves its start alone', async () => {
    const { card, start } = await openBoard('2025-05-03T05:00:00Z', '2025-05-03T06:00:00Z');
    expect(card.textContent).toContain('07:00–08:00');
    expect(start.value).toBe('7');

    const grip = card.querySelector('.cursor-ns-resize.bottom-0')!;
    const fire = (target: EventTarget, type: string, clientY: number) =>
      act(async () => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY }));
      });
    await fire(grip, 'pointerdown', 0);
    await fire(window, 'pointermove', 0);
    await fire(window, 'pointermove', 400);
    await fire(window, 'pointerup', 400);
    await page.settle();

    const body = vi
      .mocked(apiRequest)
      .mock.calls.find(([, path, init]) => path.endsWith('/s-1') && init?.method)?.[2]?.body as {
      startTime: string;
      endTime: string;
    };
    expect(body.startTime).toBe('2025-05-03T05:00:00.000Z');
    expect(Date.parse(body.endTime)).toBeGreaterThan(Date.parse('2025-05-03T06:00:00Z'));
  });

  it('does not open the day earlier for a session with no venue: it is in the drawer', async () => {
    const { start } = await openBoard('2025-05-03T05:00:00Z', '2025-05-03T06:00:00Z', null);
    expect(start.value).toBe('8');
  });

  it('keeps the start hour the organiser picked when the end hour changes on such a day', async () => {
    pickedHours = JSON.stringify({ startHour: 9, endHour: 18 });
    const { end } = await openBoard('2025-05-03T05:00:00Z', '2025-05-03T06:00:00Z');
    await act(async () => {
      end.value = '19';
      end.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(JSON.parse(pickedHours)).toEqual({ startHour: 9, endHour: 19 });
  });

  it('leaves the hour the organiser picked when nothing starts before it', async () => {
    pickedHours = JSON.stringify({ startHour: 9, endHour: 18 });
    const { start } = await openBoard('2025-05-03T08:00:00Z', '2025-05-03T09:00:00Z');
    expect(start.value).toBe('9');
    // No hour that would hide the 10:00 card is offered.
    expect([...start.options].at(-1)?.value).toBe('10');
  });
});
