/** A piste runs late: the organiser comes from Live, pushes it, and tells the people (UX U3, U12). */
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import SchedulePage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams('piste=L2'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const EVENT = '/api/v1/events/ev1';
/** The board sends its saves by their whole address. */
const PLACE = `POST http://api.test${EVENT}/schedule/placements`;
const HOUR = 60 * 60_000;
/** Noon today, on the Event's clock: the board measures a delay today alone. */
const NOON = `${new Date().toISOString().slice(0, 10)}T12:00:00.000Z`;
const at = (minutes: number) => new Date(Date.parse(NOON) + minutes * 60_000).toISOString();
const bout = (n: number, minutes: number, over = {}) => ({
  ...{ id: `m${n}`, label: `L2-P1-M0${n}`, status: 'scheduled', liceId: 'L2', poolId: 'p1' },
  ...{ scheduledAt: at(minutes), durationMinutes: 10, tournamentName: 'Longsword', ...over },
});
const reads = () => ({
  [EVENT]: {
    ...{ id: 'ev1', name: 'Open', status: 'running', timezone: 'UTC' },
    ...{ start_date: NOON.slice(0, 10), end_date: NOON.slice(0, 10) },
  },
  [`${EVENT}/lices`]: ['L1', 'L2'].map((id, sortOrder) => ({
    ...{ id, name: `Piste ${id}`, sortOrder, venueId: null },
  })),
  // The bout on the piste started half an hour late.
  [`${EVENT}/schedule`]: [
    bout(1, 0, { status: 'running', startedAt: at(30) }),
    bout(2, 10),
    bout(3, 40),
    bout(4, 50),
  ],
  [`${EVENT}/programme`]: [],
  [`${EVENT}/programme/planner/blocks`]: [],
  [`${EVENT}/schedule/changes`]: { undo: null, redo: null, entries: [] },
  [`${EVENT}/live-state`]: null,
  [`${EVENT}/referee-crew-conflicts`]: { conflicts: [], checkedAt: '' },
  [`${EVENT}/referee-match-assignments`]: { assignments: [], registrations: [], teamMembers: [] },
});

let page: OpenedPage;
const seen: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOON) + HOUR / 2, toFake: ['Date'] });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  seen.length = 0;
  Element.prototype.scrollIntoView = function (this: Element) {
    seen.push(this.id);
  };
});
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});

it('opens on the piste of the link, and offers a message once the piste is pushed', async () => {
  page = await openEventPage(<SchedulePage />, reads(), { [PLACE]: { saved: 3 } });
  expect(seen).toEqual(['piste-head-L2']);
  const link = () =>
    [...document.querySelectorAll('a')].find(
      (a) => a.textContent === 'Tell the fighters and the referees',
    );
  expect(link()).toBeUndefined();

  const push = [...document.querySelectorAll('button')].find((b) =>
    /^\+\d+$/.test(b.textContent!),
  )!;
  const minutes = Number(push.textContent!.slice(1));
  await act(async () => push.click());
  await page.settle();
  expect(page.writes()).toEqual([PLACE]);
  const query = new URL(link()!.href, 'http://admin.test').searchParams;
  expect(query.get('targetType')).toBe('fighters_and_referees');
  expect(query.get('title')).toBe(`Piste L2: ${minutes} min later`);
  expect(seen).toHaveLength(1);
});

it('offers no message for a push the server refused', async () => {
  page = await openEventPage(<SchedulePage />, reads());
  const push = [...document.querySelectorAll('button')].find((b) =>
    /^\+\d+$/.test(b.textContent!),
  )!;
  await act(async () => push.click());
  await page.settle();
  expect(document.body.textContent).not.toContain('Tell the fighters and the referees');
});
