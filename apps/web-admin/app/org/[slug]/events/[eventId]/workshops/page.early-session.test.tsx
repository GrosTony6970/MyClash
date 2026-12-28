import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import {
  openEventPage,
  refused,
  SHEET_READ,
  sheetOf,
  type OpenedPage,
} from '../archived-page.fixtures';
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
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2025-05-03T04:00:00Z'));
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

async function openBoard(
  startsAt: string,
  endsAt: string,
  {
    venueId = 'v-1',
    hours = {},
    saves = {},
  }: {
    venueId?: string | null;
    hours?: object;
    saves?: Record<string, unknown>;
  } = {},
) {
  page = await openEventPage(
    <WorkshopsAdminPage />,
    { ...reads(startsAt, endsAt, venueId), [SHEET_READ]: sheetOf(hours) },
    { 'PATCH /api/v1/workshop-sessions/s-1': {}, ...saves },
  );
  const tab = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Workshop schedule',
  )!;
  await act(async () => tab.click());
  await page.settle();
  const card = document.body.querySelector('main [draggable][role="button"]')!;
  return { card, hours: hoursDrawn() };
}

/** The hours down the side of the board. */
const hoursDrawn = () =>
  [...document.body.querySelectorAll('main .right-1.font-mono')].map((label) => label.textContent!);
const fire = (target: EventTarget, type: string, clientY: number) =>
  act(async () => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientY }));
  });
/** Drags the bottom edge of the card down. */
async function lengthen(card: Element) {
  const grip = card.querySelector('.cursor-ns-resize.bottom-0')!;
  await fire(grip, 'pointerdown', 0);
  await fire(window, 'pointermove', 0);
  await fire(window, 'pointermove', 400);
  await fire(window, 'pointerup', 400);
  await page.settle();
}

describe('a Workshop session that starts before the board does', () => {
  it('is drawn at its own hour, and a resize leaves its start alone', async () => {
    const { card, hours } = await openBoard('2025-05-03T05:00:00Z', '2025-05-03T06:00:00Z');
    expect(card.textContent).toContain('07:00–08:00');
    expect(hours[0]).toBe('07:00');

    await lengthen(card);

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
    const { hours } = await openBoard('2025-05-03T05:00:00Z', '2025-05-03T06:00:00Z', {
      venueId: null,
    });
    expect(hours[0]).toBe('08:00');
  });
});

describe('the hours of the day on the Workshops board (ruling 1878)', () => {
  // 11:00 to 12:00 in Paris.
  const NOON = ['2025-05-03T09:00:00Z', '2025-05-03T10:00:00Z'] as const;

  it('are the only ones drawn, by whole hours', async () => {
    const own = { dayEndTime: '16:30', dayHours: [{ dayIndex: 0, start: '10:30' }] };
    const { hours } = await openBoard(...NOON, { hours: own });
    expect(hours).toEqual(['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00']);
  });

  it('refuse a session past the end, and the button makes the day longer', async () => {
    const outside = refused({
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'English',
      code: 'outside_day_hours',
      details: {
        dayIndex: 0,
        hours: { start: '08:00', end: '14:00' },
        hold: { start: '08:00', end: '15:00' },
        thing: { kind: 'session' },
        from: '11:00',
        to: '14:20',
        count: 1,
      },
      validationErrors: null,
    });
    const { card } = await openBoard(...NOON, {
      hours: { dayEndTime: '14:00' },
      saves: {
        'PATCH /api/v1/workshop-sessions/s-1': outside,
        'PUT /api/v1/events/ev1/programme/config': {},
      },
    });
    await lengthen(card);
    // Sent as it was pulled, past 14:00: stopped at the closing hour, it would never be refused.
    const pulled = vi
      .mocked(apiRequest)
      .mock.calls.find(([, path, init]) => path.endsWith('/s-1') && init?.method)![2]!.body;
    const { endTime } = pulled as { endTime: string };
    expect(Date.parse(endTime)).toBeGreaterThan(Date.parse('2025-05-03T12:00:00Z'));
    const alert = document.body.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('That day runs from 08:00 to 14:00');

    const button = [...alert.querySelectorAll('button')].find(
      (b) => b.textContent === 'End this day at 15:00',
    )!;
    await act(async () => button.click());
    await page.settle();
    const saved = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'PUT');
    // The Event has one day: its own hours change.
    expect(saved![2]!.body).toMatchObject({ dayStartTime: '08:00', dayEndTime: '15:00' });
    expect(alert.isConnected).toBe(false);
    expect(hoursDrawn().at(-1)).toBe('15:00');
  });
});
