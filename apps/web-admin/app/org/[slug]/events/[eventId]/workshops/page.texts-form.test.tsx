import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import {
  EVENT_ID,
  FAILED_READ,
  openEventPage,
  type,
  type OpenedPage,
} from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * Ruling 557: the organiser writes a Workshop's catalogue line and its prerequisites in the
 * Workshop form. "Saturday longsword" has the line "Your first steps"; the organiser empties it
 * and writes "Bring a mask" as its prerequisites.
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
      shortDescription: 'Your first steps',
      prerequisites: null,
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
      sessions: [],
    },
  ],
  [`/api/v1/events/${EVENT_ID}/workshop-breaks`]: [],
  '/api/v1/workshops/w-1': { descriptionMd: null },
};

const WORKSHOPS = `/api/v1/events/${EVENT_ID}/workshops` as const;
const DESCRIBED = { ...READS, '/api/v1/workshops/w-1': { descriptionMd: 'Six hours of cuts.' } };
const description = () =>
  document.body.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea[rows="3"]')!;

const capacity = () =>
  document.body.querySelector<HTMLInputElement>('[role="dialog"] input[type="number"]')!;
const SESSION = {
  id: 's-1',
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
};

let page: OpenedPage;
afterEach(() => page.unmount());

const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
};
const field = (id: string) =>
  document.body.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[role="dialog"] #${id}`)!;
const patchBody = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.find(
      ([, p, init]) => p === '/api/v1/workshops/w-1' && init?.method === 'PATCH',
    )?.[2]?.body;

describe("the Workshop form's description", () => {
  it('can be emptied', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, DESCRIBED, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');
    expect(description().value).toBe('Six hours of cuts.');
    await act(async () => type(description(), ''));
    await press('Save');
    expect(patchBody()).toEqual({ descriptionMd: null });
  });

  it('is not sent when it was not touched, nor when it could not be read', async () => {
    const unread = { ...READS, '/api/v1/workshops/w-1': FAILED_READ };
    for (const reads of [DESCRIBED, unread]) {
      page = await openEventPage(<WorkshopsAdminPage />, reads, {
        'PATCH /api/v1/workshops/w-1': {},
      });
      await press('Edit');
      // An empty box over a stored text: the form says so.
      expect(document.body.textContent!.includes('could not be loaded')).toBe(reads === unread);
      await press('Save');
      expect(patchBody()).toEqual({});
      if (reads === DESCRIBED) page.unmount();
      vi.mocked(apiRequest).mockClear();
    }
  });

  /** The page with the read of the description held back until `answer()`. */
  async function openSlow() {
    page = await openEventPage(<WorkshopsAdminPage />, DESCRIBED, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    const server = vi.mocked(apiRequest).getMockImplementation()!;
    let answer = () => {};
    const slow = new Promise<void>((resolve) => (answer = resolve));
    vi.mocked(apiRequest).mockImplementation(async (...args) => {
      if (args[1] === '/api/v1/workshops/w-1' && !args[2]?.method) await slow;
      return server(...args);
    });
    return async () => {
      answer();
      await page.settle();
    };
  }

  it('keeps what was typed before the stored one came', async () => {
    const answer = await openSlow();
    await press('Edit');
    await act(async () => type(description(), 'New words'));
    await answer();
    expect(description().value).toBe('New words');
    await press('Save');
    expect(patchBody()).toEqual({ descriptionMd: 'New words' });
  });

  it('never lands in the form of another Workshop', async () => {
    const answer = await openSlow();
    await press('Edit');
    await press('Cancel');
    await press('+ New workshop');
    await answer();
    expect(description().value).toBe('');
  });
});

describe("the Workshop form's two short texts", () => {
  it('shows the stored ones, and saves a written one and an emptied one (null clears it)', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');

    expect(field('workshop-short-description').value).toBe('Your first steps');
    expect(field('workshop-prerequisites').value).toBe('');

    await act(async () => type(field('workshop-short-description'), ''));
    await act(async () => type(field('workshop-prerequisites'), '  Bring a mask '));
    await press('Save');

    expect(patchBody()).toMatchObject({ shortDescription: null, prerequisites: 'Bring a mask' });
  });

  it("sends neither when neither was touched, so the instructor's newer text is kept", async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');
    await press('Save');

    expect(patchBody()).toEqual({});
  });

  // The instructor made it "beginner" and wrote it in French on their own page, after this list was read.
  it('sends the one field that was changed, and no old value of another', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');
    const title = document.body.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="text"]',
    )!;
    await act(async () => type(title, 'Sunday longsword'));
    await press('Save');

    expect(patchBody()).toEqual({ title: 'Sunday longsword' });
  });

  it('keeps a Workshop with no limit of seats without one', async () => {
    const [stored] = READS[WORKSHOPS] as Array<Record<string, unknown>>;
    const reads = { ...READS, [WORKSHOPS]: [{ ...stored, capacity: null }] };
    page = await openEventPage(<WorkshopsAdminPage />, reads, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');
    expect(capacity().value).toBe('');
    expect(capacity().placeholder).toBe('No limit');
    await press('Save');
    expect(patchBody()).toEqual({});
  });

  // 25 people are booked in it: a question about seats, for a title, would be about nothing.
  it('asks nothing about seats when the capacity was not touched', async () => {
    const [stored] = READS[WORKSHOPS] as Array<Record<string, unknown>>;
    const sessions = [{ ...SESSION, confirmedCount: 25 }];
    for (const limit of [null, 12]) {
      const reads = { ...READS, [WORKSHOPS]: [{ ...stored, capacity: limit, sessions }] };
      page = await openEventPage(<WorkshopsAdminPage />, reads, {
        'PATCH /api/v1/workshops/w-1': {},
      });
      await press('Edit');
      const title = document.body.querySelector<HTMLInputElement>(
        '[role="dialog"] input[type="text"]',
      )!;
      await act(async () => type(title, 'Sunday longsword'));
      await press('Save');
      expect(patchBody()).toEqual({ title: 'Sunday longsword' });
      vi.mocked(apiRequest).mockClear();
      if (limit === null) page.unmount();
    }
  });

  it('sets a limit, takes it away, and lets the number be typed again', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');
    await act(async () => type(capacity(), ''));
    expect(capacity().value).toBe('');
    await act(async () => type(capacity(), '20'));
    expect(capacity().value).toBe('20');
    await act(async () => type(capacity(), ''));
    await press('Save');
    expect(patchBody()).toEqual({ capacity: null });
  });

  it('sends both on a new Workshop', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      [`POST /api/v1/events/${EVENT_ID}/workshops`]: { id: 'w-new' },
    });
    await press('+ New workshop');
    const title = document.body.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="text"]',
    )!;
    await act(async () => type(title, 'Dagger intro'));
    await act(async () => type(field('workshop-short-description'), 'Daggers, gently'));
    await act(async () => type(field('workshop-prerequisites'), 'Gloves'));
    await press('Create');

    const body = vi
      .mocked(apiRequest)
      .mock.calls.find(
        ([, p, init]) => p === `/api/v1/events/${EVENT_ID}/workshops` && init?.method === 'POST',
      )?.[2]?.body;
    expect(body).toMatchObject({ shortDescription: 'Daggers, gently', prerequisites: 'Gloves' });
  });

  it('after a refused session keeps the new Workshop open, a box emptied then is sent', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      [`POST /api/v1/events/${EVENT_ID}/workshops`]: { id: 'w-new' },
      'PATCH /api/v1/workshops/w-new': {},
      // No answer seeded for 'POST /api/v1/workshops/w-new/sessions': the session is refused.
    });
    await press('+ New workshop');
    const title = document.body.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="text"]',
    )!;
    await act(async () => type(title, 'Dagger intro'));
    await act(async () => type(field('workshop-prerequisites'), 'Gloves'));
    const startTime = document.body.querySelector<HTMLInputElement>(
      '[role="dialog"] [aria-label="Start time"]',
    )!;
    const day = document.body.querySelector<HTMLInputElement | HTMLSelectElement>(
      '[role="dialog"] [aria-label="Day (optional)"]',
    )!;
    await act(async () => type(day, '2026-05-02'));
    await act(async () => type(startTime, '10:00'));
    await act(async () => startTime.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await press('Create');
    expect(page.writes()).toContain('POST /api/v1/workshops/w-new/sessions');

    await act(async () => type(field('workshop-prerequisites'), ''));
    await press('Save');

    const patch = vi
      .mocked(apiRequest)
      .mock.calls.find(
        ([, p, init]) => p === '/api/v1/workshops/w-new' && init?.method === 'PATCH',
      )?.[2]?.body;
    expect(patch).toMatchObject({ prerequisites: null });
  });
});
