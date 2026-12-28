/**
 * The edit window of an Event saves its venues as one whole list. The venues of the Event not read, or
 * not yet, no box was ticked, and a Save of a new name took every venue off the Event.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import {
  EVENTS_READ,
  FAILED_READ,
  openEventPage,
  refused,
  type OpenedPage,
} from './[eventId]/archived-page.fixtures';
import EventsPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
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

const EVENT = {
  ...{ id: 'ev1', slug: 'open', name: 'Open', status: 'published', event_kind: 'standard' },
  ...{ start_date: '2027-05-22', end_date: '2027-05-23', city: 'Lyon', country: 'FR' },
};
const VENUES = '/api/v1/events/ev1/venues';
const SAVE_EVENT = 'PATCH /api/v1/events/ev1';
const SAVE_VENUES = `PUT ${VENUES}`;
const HALL = { id: 'v-1', name: 'Grande halle', hosts_tournament: true, hosts_workshop: false };
const GYM = { id: 'v-2', name: 'Gymnase', hosts_tournament: false, hosts_workshop: true };

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

const button = (label: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label).at(-1);
const press = async (label: string) => {
  await act(async () => button(label)!.click());
  await opened!.settle();
};
const ticked = () =>
  [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')]
    .filter((input) => input.checked)
    .map((input) => input.closest('label')?.textContent);

async function edit(venues: unknown, taken: Record<string, unknown> = {}) {
  opened = await openEventPage(
    <EventsPage />,
    {
      [EVENTS_READ]: [EVENT],
      '/api/v1/organizations/org-1/venues': [HALL, GYM],
      '/api/v1/organizations/org-1/deletion-requests?status=pending': [],
      [VENUES]: venues,
    },
    { [SAVE_EVENT]: EVENT, [SAVE_VENUES]: { blocked: [] }, ...taken },
  );
  await press('Edit');
}

describe('the venues in the edit window of an Event', () => {
  it('are left as they are by a Save when they were not read', async () => {
    await edit(FAILED_READ);
    expect(document.body.textContent).toContain('they stay as they are');
    expect(document.querySelectorAll('[role="dialog"] input[type="checkbox"]')).toHaveLength(0);
    await press('Save changes');
    expect(opened!.writes()).toEqual([SAVE_EVENT]);
  });

  it('are left as they are by a Save made before they were read', async () => {
    await edit(() => new Promise(() => undefined));
    await press('Save changes');
    expect(opened!.writes()).toEqual([SAVE_EVENT]);
  });

  it('are ticked once Retry reads them, and saved whole', async () => {
    let down = true;
    await edit(() => (down ? FAILED_READ : [{ id: 'v-2' }]));
    down = false;
    await press('Retry');
    expect(ticked()).toEqual([expect.stringContaining('Gymnase')]);
    await press('Save changes');
    expect(opened!.writes()).toEqual([SAVE_EVENT, SAVE_VENUES]);
    const sent = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'PUT');
    expect(sent?.[2]?.body).toEqual({ venueIds: ['v-2'] });
  });

  it('that were refused are said, and the window stays open', async () => {
    const failure = { ok: false, kind: 'network' } as const;
    await edit([{ id: 'v-1' }], { [SAVE_VENUES]: refused(failure) });
    await press('Save changes');
    const said = document.querySelector('[role="dialog"] [role="alert"]')?.textContent;
    expect(said).toContain('its venues could not be saved');
    expect(said).toContain('Could not reach the server');
  });
});
