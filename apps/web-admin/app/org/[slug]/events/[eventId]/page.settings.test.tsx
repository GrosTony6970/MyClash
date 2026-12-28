import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import {
  EVENT_ID,
  EVENTS_READ,
  FAILED_READ,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from './archived-page.fixtures';
import EventDetailPage from './page';

/**
 * Every setting of an Event in one section of its page, with one Save (ruling 1882). The dates were in
 * a window of the Events list, the timezone here.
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

const EV = `/api/v1/events/${EVENT_ID}`;
const SAVE = `PATCH ${EV}`;
const SAVE_VENUES = `PUT ${EV}/venues`;
const ROW = {
  ...{ id: EVENT_ID, slug: 'open-2026', name: 'Open 2026', status: 'draft' },
  ...{ event_kind: 'standard', start_date: '2026-06-06', end_date: '2026-06-07' },
  ...{ city: 'Lyon', country: 'FR', timezone: 'Asia/Tokyo', logo_url: null },
  ...{ public_landing_md: 'Welcome', ai_spend_cap_eur: 5 },
};
const venue = (id: string, name: string) => ({
  ...{ id, name, hosts_tournament: true, hosts_workshop: false },
});
const totals = {
  ...{ tournaments: 0, registeredFighters: 0, waitlistedFighters: 0, maxParticipants: null },
  ...{ maxWaitlist: null, uniqueFighters: 0, uniqueReferees: 0, clubsRepresented: 0 },
};
const stats = (status: string) => ({
  event: { ...{ id: EVENT_ID, name: 'Open 2026', slug: 'open-2026', status }, logoUrl: null },
  totals,
  workshops: { workshops: 0, sessions: 0, seatsTaken: 0, seats: 0, waitlisted: 0 },
  tournaments: [],
});
const READS = {
  [EVENTS_READ]: [ROW],
  [`${EV}/tournaments`]: [],
  [`${EV}/dashboard-stats`]: stats('draft'),
  [`${EV}/readiness`]: { eventId: EVENT_ID, tournaments: [], checks: [], worst: 'ok', counts: {} },
  '/api/v1/organizations/org-1/ai-settings': { provider: 'anthropic', hasKey: true },
  [`${EV}/ai-usage`]: { totalSpendEur: 1, cap: 5, remainingEur: 4, callCount: 2 },
  '/api/v1/organizations/org-1/venues': [venue('v1', 'Grande halle'), venue('v2', 'Gymnase')],
  [`${EV}/venues`]: [{ id: 'v1' }],
};

let page: OpenedPage;
const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockReset();
  Element.prototype.scrollIntoView = scrolled;
});
afterEach(() => page.unmount());

const section = () => document.getElementById('settings')!;
/** The field under a label of the section. */
const field = (label: string) =>
  [...section().querySelectorAll('label')]
    .find((l) => l.textContent?.startsWith(label))!
    .querySelector<HTMLInputElement>('input, select, textarea')!;
const button = (text: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const put = (label: string, value: string) => act(async () => type(field(label), value));
async function press(target: HTMLElement) {
  await act(async () => target.click());
  await page.settle();
}
const bodyOf = (method: string) =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === method)
    .at(-1)?.[2]?.body;

it('holds every setting, as stored', async () => {
  page = await openEventPage(<EventDetailPage />, READS);
  const shown = Object.fromEntries(
    [
      'Event name',
      'Visibility',
      'Start date',
      'End date',
      'City',
      'Event timezone',
      'Spend cap',
    ].map((label) => [label, field(label).value]),
  );
  expect(shown).toEqual({
    ...{ 'Event name': 'Open 2026', Visibility: 'draft', City: 'Lyon' },
    ...{ 'Start date': '2026-06-06', 'End date': '2026-06-07' },
    ...{ 'Event timezone': 'Asia/Tokyo', 'Spend cap': '5' },
  });
  expect(field('Grande halle').checked).toBe(true);
  expect(field('Gymnase').checked).toBe(false);
  expect(button('Save changes').disabled).toBe(true);
});

it('has nothing to save once an edit is taken back', async () => {
  page = await openEventPage(<EventDetailPage />, READS);
  await put('City', 'Grenoble');
  expect(button('Save changes').disabled).toBe(false);
  await put('City', 'Lyon');
  expect(button('Save changes').disabled).toBe(true);
});

it('saves the edited fields alone, in one save', async () => {
  page = await openEventPage(<EventDetailPage />, READS, { [SAVE]: { ...ROW, city: null } });
  await put('City', '');
  await put('End date', '2026-06-08');
  await put('Spend cap', '7.5');
  await press(button('Save changes'));

  expect(page.writes()).toEqual([SAVE]);
  expect(bodyOf('PATCH')).toEqual({ city: null, endDate: '2026-06-08', aiSpendCapEur: 7.5 });
  expect(section().textContent).toContain('Event updated.');
  // Every page of the Event reads its status from the club's list: read again after the save.
  const lists = vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith(EVENTS_READ));
  expect(lists).toHaveLength(2);
});

it('keeps an edit when the Event changes under it, and never sends the old status back', async () => {
  const publish = `POST ${EV}/publish`;
  page = await openEventPage(<EventDetailPage />, READS, { [publish]: {}, [SAVE]: ROW });
  await put('City', 'Grenoble');
  page.answer(`${EV}/dashboard-stats`, stats('published'));
  page.answer(EVENTS_READ, [{ ...ROW, status: 'published' }]);
  await press(document.body.querySelector<HTMLElement>('button[role="switch"]')!);

  expect(field('Visibility').value).toBe('published');
  expect(field('City').value).toBe('Grenoble');
  await press(button('Save changes'));
  expect(bodyOf('PATCH')).toEqual({ city: 'Grenoble' });
});

it('saves the venues when a tick changed, and names those the server kept', async () => {
  page = await openEventPage(<EventDetailPage />, READS, {
    [SAVE_VENUES]: { blocked: [{ venueId: 'v1' }] },
  });
  await press(field('Grande halle'));
  await press(field('Gymnase'));
  await press(button('Save changes'));

  expect(page.writes()).toEqual([SAVE_VENUES]);
  expect(bodyOf('PUT')).toEqual({ venueIds: ['v2'] });
  expect(section().textContent).toContain('were kept: Grande halle.');
  expect(field('Grande halle').checked).toBe(true);
});

it('puts the changed boxes over the venues the Event has at that moment', async () => {
  page = await openEventPage(<EventDetailPage />, READS, { [SAVE_VENUES]: { blocked: [] } });
  // Somebody added a third venue since this page was opened: this page never saw it.
  page.answer(`${EV}/venues`, [{ id: 'v1' }, { id: 'v3' }]);
  await press(field('Gymnase'));
  await press(button('Save changes'));
  expect(bodyOf('PUT')).toEqual({ venueIds: ['v1', 'v3', 'v2'] });
});

it('saves no venues when it cannot read them again', async () => {
  page = await openEventPage(<EventDetailPage />, READS, { [SAVE_VENUES]: { blocked: [] } });
  page.answer(`${EV}/venues`, FAILED_READ);
  await press(field('Gymnase'));
  await press(button('Save changes'));
  expect(page.writes()).toEqual([]);
  expect(section().textContent).toContain('its venues could not be saved');
});

it('has nothing to save once a box is ticked back', async () => {
  page = await openEventPage(<EventDetailPage />, READS);
  await press(field('Gymnase'));
  await press(field('Gymnase'));
  expect(button('Save changes').disabled).toBe(true);
});

it('keeps an AI text that lands while a save is on its way', async () => {
  const write = `POST /api/v1/generated-content/organizer_content/${EVENT_ID}/generate?locale=en`;
  let landed: (text: object) => void = () => undefined;
  let saved: (row: object) => void = () => undefined;
  page = await openEventPage(<EventDetailPage />, READS, {
    [write]: () => new Promise((resolve) => (landed = resolve)),
    [SAVE]: () => new Promise((resolve) => (saved = resolve)),
  });
  await put('City', 'Grenoble');
  await press(button('Draft with AI'));
  await press(button('Save changes'));
  await act(async () => landed({ content: 'Come and fight' }));
  await act(async () => saved({ ...ROW, city: 'Grenoble' }));
  await page.settle();
  expect(field('Public landing content').value).toBe('Come and fight');
  expect(button('Save changes').disabled).toBe(false);
});

it('offers to close again an Event whose close stopped half way', async () => {
  const half = (status: string) => ({
    ...READS,
    '/api/v1/organizations/org-1/ai-settings': null,
    [`${EV}/tournaments`]: [{ id: 't1', slug: 'sabre', name: 'Sabre', status }],
    [`${EV}/dashboard-stats`]: stats('completed'),
    [EVENTS_READ]: [{ ...ROW, status: 'completed' }],
  });
  page = await openEventPage(<EventDetailPage />, half('running'), { [SAVE]: ROW });
  await press(button('Close the event'));
  await press([...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].at(-1)!);
  expect(bodyOf('PATCH')).toEqual({ status: 'completed' });
  page.unmount();

  page = await openEventPage(<EventDetailPage />, half('completed'));
  expect(button('Close the event')).toBeUndefined();
});

/**
 * The venues are saved as one whole list. Not read, or not yet, no box was ticked, and a Save of a new
 * name took every venue off the Event.
 */
it.each([
  ["the Event's", `${EV}/venues`],
  ["the club's", '/api/v1/organizations/org-1/venues'],
])(
  'leaves the venues as they are when %s were not read, until Retry reads them',
  async (_, read) => {
    let down = true;
    const answer = (READS as Record<string, unknown>)[read];
    const reads = { ...READS, [read]: () => (down ? FAILED_READ : answer) };
    page = await openEventPage(<EventDetailPage />, reads, { [SAVE]: ROW });
    expect(section().textContent).toContain('they stay as they are');
    expect(section().querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    await put('Event name', 'Open');
    await press(button('Save changes'));
    expect(page.writes()).toEqual([SAVE]);

    down = false;
    await press(button('Retry'));
    expect(field('Grande halle').checked).toBe(true);
  },
);

it('leaves the venues as they are on a Save made before they were read', async () => {
  const reads = { ...READS, [`${EV}/venues`]: () => new Promise(() => undefined) };
  page = await openEventPage(<EventDetailPage />, reads, { [SAVE]: ROW });
  await put('Event name', 'Open');
  await press(button('Save changes'));
  expect(page.writes()).toEqual([SAVE]);
});

it('says that the venues were refused, and keeps the ticks to save again', async () => {
  const failure = { ok: false, kind: 'network' } as const;
  page = await openEventPage(<EventDetailPage />, READS, { [SAVE_VENUES]: refused(failure) });
  await press(field('Gymnase'));
  await press(button('Save changes'));
  const said = section().querySelector('[role="alert"]')?.textContent;
  expect(said).toContain('its venues could not be saved');
  expect(said).toContain('Could not reach the server');
  expect(field('Gymnase').checked).toBe(true);
  expect(button('Save changes').disabled).toBe(false);
});

it('asks before it closes the Event', async () => {
  page = await openEventPage(<EventDetailPage />, READS, { [SAVE]: ROW });
  await put('Visibility', 'completed');
  await press(button('Save changes'));

  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
  expect(page.writes()).toEqual([]);
});

it('says it could not read the settings, and offers no form over it', async () => {
  page = await openEventPage(<EventDetailPage />, { ...READS, [EVENTS_READ]: FAILED_READ });
  expect(section().querySelector('[role="alert"]')).not.toBeNull();
  expect(section().querySelector('form')).toBeNull();
});

it('is closed on an archived Event', async () => {
  const archived = { ...READS, [EVENTS_READ]: [{ ...ROW, status: 'archived' }] };
  page = await openEventPage(<EventDetailPage />, archived);
  expect(field('Event name').matches(':disabled')).toBe(true);
  expect(button('Save changes').disabled).toBe(true);
});

it('comes to the top for a reader sent to it by "Edit", and only for them', async () => {
  page = await openEventPage(<EventDetailPage />, READS);
  expect(scrolled).not.toHaveBeenCalled();
  page.unmount();

  window.location.hash = '#settings';
  page = await openEventPage(<EventDetailPage />, READS);
  expect(scrolled.mock.contexts).toEqual([section()]);
});
