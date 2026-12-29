import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, refused, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * The Workshop form lists its sessions (slice 2.1, rulings 515, 524). "Saturday longsword" runs
 * Saturday 10:00 (Paris). The organiser adds Sunday 14:00 in the form, or removes Saturday. The
 * form held one day and time, so a second session could not be made there.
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

const READS = {
  [`/api/v1/events/${EVENT_ID}`]: {
    id: EVENT_ID,
    status: 'running',
    start_date: '2026-05-02',
    end_date: '2026-05-03',
    timezone: 'Europe/Paris',
  },
  [`/api/v1/events/${EVENT_ID}/instructors`]: [],
  '/api/v1/organizations/org-1/venues': [],
  [`/api/v1/events/${EVENT_ID}/workshops`]: [
    {
      id: 'w-1',
      slug: 'w-1',
      title: 'Saturday longsword',
      category: null,
      level: null,
      weapon: null,
      language: 'en',
      capacity: 12,
      durationMinutes: 60,
      status: 'published',
      color: null,
      coverImageUrl: null,
      venueId: null,
      venue: null,
      instructors: [],
      sessions: [
        {
          id: 's-saturday',
          startsAt: '2026-05-02T08:00:00.000Z',
          endsAt: '2026-05-02T09:00:00.000Z',
          locationLabel: null,
          venueId: null,
          areaId: null,
          venue: null,
          area: null,
          capacity: 12,
          confirmedCount: 0,
          status: 'scheduled',
        },
      ],
    },
  ],
  [`/api/v1/events/${EVENT_ID}/workshop-breaks`]: [],
  '/api/v1/workshops/w-1': { descriptionMd: null },
  '/api/v1/workshop-sessions/s-saturday/roster': [],
};

let page: OpenedPage;
afterEach(() => page.unmount());

const open = async () => {
  page = await openEventPage(<WorkshopsAdminPage />, READS, {
    'PATCH /api/v1/workshops/w-1': {},
    'POST /api/v1/workshops/w-1/sessions': { id: 's-sunday' },
    'DELETE /api/v1/workshop-sessions/s-saturday': undefined,
  });
};
const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === label || b.getAttribute('aria-label') === label,
  );
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
};
const fields = (label: string) => [
  ...document.body.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
    `[role="dialog"] [aria-label="${label}"]`,
  ),
];
const fill = async (field: HTMLInputElement | HTMLSelectElement, value: string) => {
  await act(async () => type(field, value));
  // The time field keeps its value on blur.
  await act(async () => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
};
const bodyOf = (method: string, path: string) =>
  vi.mocked(apiRequest).mock.calls.find(([, p, init]) => p === path && init?.method === method)?.[2]
    ?.body;

describe('the Workshop form, its sessions', () => {
  it('shows each session as a line', async () => {
    await open();
    await press('Edit');
    expect(fields('Start time').map((f) => f.value)).toEqual(['10:00']);
  });

  it('adds a session beside the one it has, and leaves that one as it is', async () => {
    await open();
    await press('Edit');
    await press('Add a session');
    await fill(fields('Day (optional)')[1]!, '2026-05-03');
    await fill(fields('Start time')[1]!, '14:00');
    await press('Save');

    expect(page.writes()).toEqual([
      'PATCH /api/v1/workshops/w-1',
      'POST /api/v1/workshops/w-1/sessions',
    ]);
    // 14:00 in Paris, and the Workshop's 60 minutes.
    expect(bodyOf('POST', '/api/v1/workshops/w-1/sessions')).toMatchObject({
      startTime: '2026-05-03T12:00:00.000Z',
      endTime: '2026-05-03T13:00:00.000Z',
    });
  });

  it('sends nothing for a session that would end before it starts, and says which', async () => {
    await open();
    await press('Edit');
    const end = fields('End time')[0]!;
    await act(async () => type(end, '09:00'));
    await act(async () => end.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await press('Save');
    expect(page.writes()).toEqual([]);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'A session starts at 10:00 and ends at 09:00: the end must come after the start.',
    );
  });

  it('sends nothing for a new session with a time and no day, and says which', async () => {
    await open();
    await press('Edit');
    await press('Add a session');
    await fill(fields('Start time')[1]!, '14:00');
    await press('Save');
    expect(page.writes()).toEqual([]);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'Session 2 has no day. Choose a day, or remove the session with ✕.',
    );
  });

  it('sends nothing, and deletes nothing, for a session whose start was cleared', async () => {
    await open();
    await press('Edit');
    await fill(fields('Start time')[0]!, '');
    await press('Save');
    expect(page.writes()).toEqual([]);
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'Session 1 has no start time. Type a start time, or remove the session with ✕.',
    );
  });

  it('skips a new line left empty', async () => {
    await open();
    await press('Edit');
    await press('Add a session');
    await press('Save');
    expect(page.writes()).toEqual(['PATCH /api/v1/workshops/w-1']);
  });

  it('removes a session whose line was removed', async () => {
    await open();
    await press('Edit');
    await press('Remove this session');
    await press('Save');
    expect(page.writes()).toEqual([
      'PATCH /api/v1/workshops/w-1',
      'DELETE /api/v1/workshop-sessions/s-saturday',
    ]);
  });
});

// A refused save keeps the form open and reads the list again. A colleague added a session
// meanwhile: the form did not show it, so the next Save read it as removed, and deleted it.
describe('the Workshop form, a session added by a colleague while it is open', () => {
  const LIST = `/api/v1/events/${EVENT_ID}/workshops`;
  const [workshop] = READS[LIST] as Array<{ sessions: Array<Record<string, unknown>> }>;
  const withColleague = [
    {
      ...workshop,
      sessions: [
        ...workshop!.sessions,
        {
          ...workshop!.sessions[0],
          id: 's-colleague',
          startsAt: '2026-05-03T14:00:00.000Z',
          endsAt: '2026-05-03T15:00:00.000Z',
        },
      ],
    },
  ];
  const starts = () => fields('Start time').map((f) => f.value);
  /** The ✕ of a line. The refused session is taken off, for its refusal stops a save before a delete. */
  const takeOff = (line: number) =>
    act(async () => {
      const removes = '[aria-label="Remove this session"]';
      document.body.querySelectorAll<HTMLElement>(removes)[line]!.click();
    });
  const deletes = () => page.writes().filter((w) => w.startsWith('DELETE'));
  /** The form with a new session on Sunday, which the server refuses. */
  const openRefused = async (post: unknown) => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
      'DELETE /api/v1/workshop-sessions/s-colleague': undefined,
      'PATCH /api/v1/workshop-sessions/s-saturday': {},
      'POST /api/v1/workshops/w-1/sessions': post,
    });
    page.answer('/api/v1/workshop-sessions/s-colleague/roster', []);
    await press('Edit');
    await press('Add a session');
    await fill(fields('Day (optional)')[1]!, '2026-05-03');
    await fill(fields('Start time')[1]!, '14:00');
  };
  const REFUSED = refused({
    ok: false,
    kind: 'http',
    status: 409,
    detail: 'Too late.',
    validationErrors: null,
    code: null,
    details: null,
  });

  it('shows it, and the next Save leaves it alone', async () => {
    await openRefused(REFUSED);
    page.answer(LIST, withColleague);
    await press('Save');
    const shown = starts();
    await takeOff(1);
    await press('Save');
    expect(deletes()).toEqual([]);
    expect(shown).toEqual(['10:00', '14:00', '16:00']);
  });

  describe('and Saturday moved by the colleague from 10:00 to 11:00', () => {
    const moved = [
      {
        ...workshop,
        sessions: [
          {
            ...workshop!.sessions[0],
            startsAt: '2026-05-02T09:00:00.000Z',
            endsAt: '2026-05-02T10:00:00.000Z',
          },
        ],
      },
    ];
    const SATURDAY = '/api/v1/workshop-sessions/s-saturday';
    const saturdays = () => page.writes().filter((w) => w === `PATCH ${SATURDAY}`).length;

    // The form still said 10:00, and the next Save sent it: the move was undone.
    it('shows the new time, and does not send it back', async () => {
      await openRefused(REFUSED);
      page.answer(LIST, moved);
      await press('Save');
      const shown = starts();
      await takeOff(1);
      await press('Save');
      expect(saturdays()).toBe(0);
      expect(shown).toEqual(['11:00', '14:00']);
    });

    it('sends the time the organiser typed, when both changed it', async () => {
      await openRefused(REFUSED);
      await fill(fields('Start time')[0]!, '12:00');
      page.answer(LIST, moved);
      await press('Save');
      expect(starts()).toEqual(['12:00', '14:00']);
      await takeOff(1);
      await press('Save');
      expect(saturdays()).toBe(2);
      // 12:00 in Paris.
      const last = vi
        .mocked(apiRequest)
        .mock.calls.filter(([, path]) => path === SATURDAY)
        .pop();
      expect(last?.[2]?.body).toMatchObject({ startTime: '2026-05-02T10:00:00.000Z' });
    });
  });

  it('deletes it by its ✕', async () => {
    await openRefused(REFUSED);
    page.answer(LIST, withColleague);
    await press('Save');
    await takeOff(2);
    await takeOff(1);
    await press('Save');
    expect(deletes()).toEqual(['DELETE /api/v1/workshop-sessions/s-colleague']);
  });

  it('keeps it when the list lands in the middle of the next Save', async () => {
    let land = () => {};
    const list = new Promise((resolve) => (land = () => resolve(withColleague)));
    let answer = () => {};
    let sent = 0;
    await openRefused(() =>
      ++sent === 2 ? new Promise((resolve) => (answer = () => resolve(REFUSED))) : REFUSED,
    );
    page.answer(LIST, () => list);
    await press('Save');
    // The list is still on its way: the second Save goes out, and the list lands during it.
    await press('Save');
    await act(async () => land());
    await page.settle();
    await act(async () => answer());
    await page.settle();
    expect(sent).toBe(2);
    const shown = starts();
    await takeOff(1);
    await press('Save');
    expect(deletes()).toEqual([]);
    expect(shown).toEqual(['10:00', '14:00', '16:00']);
  });
});

// Saturday was cancelled (ruling 527): its line is struck through and locked; only ✕ acts.
describe('the Workshop form, a cancelled session', () => {
  const withCancelled = () => {
    const [workshop] = READS[`/api/v1/events/${EVENT_ID}/workshops`] as Array<{
      sessions: Array<Record<string, unknown>>;
    }>;
    workshop!.sessions[0]!.status = 'cancelled';
  };
  afterEach(() => {
    const [workshop] = READS[`/api/v1/events/${EVENT_ID}/workshops`] as Array<{
      sessions: Array<Record<string, unknown>>;
    }>;
    workshop!.sessions[0]!.status = 'scheduled';
  });

  it('shows it struck through with no field to edit, and a save sends nothing for it', async () => {
    withCancelled();
    await open();
    await press('Edit');
    expect(fields('Start time')).toHaveLength(0);
    const line = document.body.querySelector('[role="dialog"] .line-through');
    expect(line?.textContent).toBe('2026-05-02 10:00–11:00');
    expect(line?.parentElement?.textContent).toContain('Cancelled');
    await press('Save');
    expect(page.writes()).toEqual(['PATCH /api/v1/workshops/w-1']);
  });

  it('deletes it by its ✕', async () => {
    withCancelled();
    await open();
    await press('Edit');
    await press('Remove this session');
    await press('Save');
    expect(page.writes()).toEqual([
      'PATCH /api/v1/workshops/w-1',
      'DELETE /api/v1/workshop-sessions/s-saturday',
    ]);
  });
});
