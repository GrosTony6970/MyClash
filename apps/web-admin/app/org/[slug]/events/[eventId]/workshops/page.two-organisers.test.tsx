import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, refused, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * Anna has the form of a Workshop open. Her save is refused on a new session, so the form stays open and
 * the list is read again. Ben changed the same Workshop meanwhile: he added Bea as an instructor, or took
 * Paul off, or deleted the Saturday session. Anna's next save took Bea off and put Paul back, for her form
 * still said so. Her form takes what Ben did, and keeps what she changed herself.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/workshops',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/hooks/useWeaponOptions', () => ({ useWeaponOptions: () => [] }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
vi.mock('./WorkshopScheduleBoard', () => ({ WorkshopScheduleBoard: () => null }));

const LIST = `/api/v1/events/${EVENT_ID}/workshops`;
const INSTRUCTORS = '/api/v1/workshops/w-1/instructors';
const SESSIONS = 'POST /api/v1/workshops/w-1/sessions';
const session = (id: string, day: string) => ({
  ...{ id, startsAt: `${day}T08:00:00.000Z`, endsAt: `${day}T09:00:00.000Z` },
  ...{ locationLabel: null, venueId: null, areaId: null, venue: null, area: null },
  ...{ capacity: 12, confirmedCount: 0, status: 'scheduled' },
});
const NAMES: Record<string, string> = { 'gp-bea': 'Bea', 'gp-paul': 'Paul', 'gp-dan': 'Dan' };
/** The Workshop as the list gives it, with these instructors and these sessions. */
const listed = (
  instructors: string[],
  sessions = [session('s-friday', '2026-05-01'), session('s-saturday', '2026-05-02')],
) => [
  {
    ...{ id: 'w-1', slug: 'w-1', title: 'Longsword', category: null, level: null, weapon: null },
    ...{ language: 'en', capacity: 12, durationMinutes: 60, status: 'published', color: null },
    ...{ coverImageUrl: null as string | null, venueId: null, venue: null },
    instructors: instructors.map((id) => ({ globalPersonId: id, displayName: NAMES[id] })),
    sessions,
  },
];
const READS = {
  [`/api/v1/events/${EVENT_ID}`]: {
    ...{ id: EVENT_ID, status: 'running', timezone: 'Europe/Paris' },
    ...{ start_date: '2026-05-01', end_date: '2026-05-03' },
  },
  [`/api/v1/events/${EVENT_ID}/instructors`]: Object.entries(NAMES).map(
    ([personId, displayName]) => ({ personId, displayName }),
  ),
  '/api/v1/organizations/org-1/venues': [],
  [`/api/v1/events/${EVENT_ID}/workshop-breaks`]: [],
  '/api/v1/workshops/w-1': { descriptionMd: null, instructors: [] },
};
const REFUSED = refused({
  ...{ ok: false, kind: 'http', status: 409, detail: 'Too late.' },
  ...{ validationErrors: null, code: null, details: null },
});

let page: OpenedPage;
afterEach(() => page.unmount());

const form = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  await act(async () => button!.click());
  await page.settle();
};
const fields = (label: string) => [
  ...form().querySelectorAll<HTMLInputElement>(`[aria-label="${label}"]`),
];
const fill = async (field: HTMLInputElement, value: string) => {
  await act(async () => type(field, value));
  await act(async () => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
};
const box = (name: string) =>
  [...form().querySelectorAll('label')]
    .find((l) => l.textContent === name)!
    .querySelector('input')!;
const tick = (name: string) => act(async () => box(name).click());
const ticked = () => Object.values(NAMES).filter((name) => box(name).checked);
const starts = () => fields('Start time').map((f) => f.value);
const takeOff = (line: number) => act(async () => fields('Remove this session')[line]!.click());
const instructorWrites = () => page.writes().filter((w) => w.includes(INSTRUCTORS));

/** Anna's form, open on `before`, with a new session on Sunday that the server refuses. */
async function openForm(before: ReturnType<typeof listed>, post: unknown = REFUSED) {
  page = await openEventPage(
    <WorkshopsAdminPage />,
    { ...READS, [LIST]: before },
    {
      'PATCH /api/v1/workshops/w-1': {},
      [SESSIONS]: post,
      [`POST ${INSTRUCTORS}`]: {},
      ...Object.fromEntries(
        Object.keys(NAMES).map((id) => [`DELETE ${INSTRUCTORS}/${id}`, undefined]),
      ),
      'PATCH /api/v1/workshop-sessions/s-saturday': {},
    },
  );
  await press('Edit');
  await press('Add a session');
  await fill(fields('Day (optional)').pop()!, '2026-05-03');
  await fill(fields('Start time').pop()!, '14:00');
}
/** Anna saves, and is refused; the list read again says what Ben did. */
async function refusedWhile(after: ReturnType<typeof listed>) {
  page.answer(LIST, after);
  await press('Save');
}
/** Anna takes her refused session off, and saves again. */
async function saveAgain() {
  await takeOff(starts().indexOf('14:00'));
  await press('Save');
}

describe('the instructors of a Workshop, changed by a colleague while its form is open', () => {
  it('keeps the one the colleague added', async () => {
    await openForm(listed(['gp-paul']));
    await refusedWhile(listed(['gp-paul', 'gp-bea']));
    const shown = ticked();
    await saveAgain();
    expect(instructorWrites()).toEqual([]);
    expect(shown).toEqual(['Bea', 'Paul']);
  });

  it('does not put back the one the colleague took off', async () => {
    await openForm(listed(['gp-paul', 'gp-bea']));
    await refusedWhile(listed(['gp-bea']));
    const shown = ticked();
    await saveAgain();
    expect(instructorWrites()).toEqual([]);
    expect(shown).toEqual(['Bea']);
  });

  it('still sends what the organiser ticked and unticked', async () => {
    await openForm(listed(['gp-paul']));
    await refusedWhile(listed(['gp-paul', 'gp-bea']));
    await tick('Dan');
    await tick('Paul');
    await saveAgain();
    expect(instructorWrites()).toEqual([`POST ${INSTRUCTORS}`, `DELETE ${INSTRUCTORS}/gp-paul`]);
  });
});

describe('the logo, removed by a save that is then refused on a session', () => {
  // Each Save after it removed the logo again: the one Ben uploaded meanwhile was lost.
  it('is removed once: the next Save leaves the logo of a colleague alone', async () => {
    const withLogo = (coverImageUrl: string) => [{ ...listed([])[0]!, coverImageUrl }];
    await openForm(withLogo('http://api.test/anna.png'));
    await press('Remove');
    await refusedWhile(withLogo('http://api.test/ben.png'));
    await saveAgain();
    const saves = vi
      .mocked(apiRequest)
      .mock.calls.filter(([, path, init]) => path.endsWith('/w-1') && init?.method === 'PATCH')
      .map(([, , init]) => init?.body);
    expect(saves).toEqual([{ coverImageUrl: null }, {}]);
    expect(form()).toBeNull();
  });
});

describe('a session made by a save whose answer was lost', () => {
  // The server made Sunday 14:00 and the wifi dropped the answer: the form showed 14:00 twice, the
  // second Save made it a second time.
  it('takes the line it was made from: one line, and no second session', async () => {
    const lost = refused({ ok: false, kind: 'network' });
    await openForm(listed([]), lost);
    const sunday = {
      ...session('s-sunday', '2026-05-03'),
      ...{ startsAt: '2026-05-03T12:00:00.000Z', endsAt: '2026-05-03T13:00:00.000Z' },
    };
    const [workshop] = listed([]);
    await refusedWhile([{ ...workshop!, sessions: [...workshop!.sessions, sunday] }]);
    const shown = starts();
    await press('Save');
    expect(page.writes().filter((w) => w === SESSIONS)).toHaveLength(1);
    expect(shown).toEqual(['10:00', '10:00', '14:00']);
    expect(form()).toBeNull();
  });
});

describe('a session cancelled by a colleague while the form is open', () => {
  // The server refuses to move a cancelled session (ruling 527): it refused every Save after.
  it('locks its line, and says that the change typed on it cannot be saved', async () => {
    const [workshop] = listed([]);
    const [friday, saturday] = workshop!.sessions;
    await openForm([workshop!]);
    await fill(fields('Start time')[1]!, '16:00');
    await refusedWhile([
      { ...workshop!, sessions: [friday!, { ...saturday!, status: 'cancelled' }] },
    ]);
    expect(starts()).toEqual(['10:00', '14:00']);
    expect(form().querySelector('.line-through')?.textContent).toBe('2026-05-02 10:00–11:00');
    expect(form().textContent).toContain(
      'It was cancelled while you were changing it. Your change cannot be saved.',
    );
    const moves = () =>
      page.writes().filter((w) => w === 'PATCH /api/v1/workshop-sessions/s-saturday').length;
    const before = moves();
    // Her refused session is the third line: the locked one has its ✕ too.
    await takeOff(2);
    await press('Save');
    expect(moves()).toBe(before);
    expect(form()).toBeNull();
  });
});

describe('a session deleted by a colleague while the form is open', () => {
  const FRIDAY_ONLY = listed([], [session('s-friday', '2026-05-01')]);
  const GONE = 'Session 2 no longer exists.';

  it('leaves the form when the organiser did not change it', async () => {
    await openForm(listed([]));
    await refusedWhile(FRIDAY_ONLY);
    expect(starts()).toEqual(['10:00', '14:00']);
    await saveAgain();
    expect(form()).toBeNull();
  });

  // The time typed on it was dropped without a word.
  it('stays when the organiser changed it, and the save says that it is gone', async () => {
    await openForm(listed([]));
    await fill(fields('Start time')[1]!, '16:00');
    await refusedWhile(FRIDAY_ONLY);
    expect(starts()).toEqual(['10:00', '16:00', '14:00']);
    const before = page.writes().length;
    await press('Save');
    expect(page.writes()).toHaveLength(before);
    expect(form().textContent).toContain(GONE);

    await takeOff(1);
    await saveAgain();
    expect(form()).toBeNull();
    expect(page.writes().filter((w) => w.startsWith('DELETE'))).toEqual([]);
  });

  it('does not take a session just made for a deleted one, over a list read too early', async () => {
    let sent = 0;
    await openForm(listed([]), () => (++sent === 1 ? { id: 's-new' } : REFUSED));
    await press('Add a session');
    await fill(fields('Day (optional)').pop()!, '2026-05-03');
    await fill(fields('Start time').pop()!, '15:00');
    // The first is made, the second refused, and the list does not have the first yet.
    await refusedWhile(listed([]));
    expect(starts()).toEqual(['10:00', '10:00', '14:00', '15:00']);
    await press('Save');
    expect(sent).toBe(3);
  });
});
