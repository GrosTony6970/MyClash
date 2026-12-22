import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * A Workshop's link name (its slug). Finding E5: the organiser types "Épée longue" and the link
 * became `p-e-longue`. Finding E8: in the edit form the link name followed a new title, but the save
 * never sent it, so the box showed a link that did not exist. The link name is fixed once the
 * Workshop exists, so links already shared keep working.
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
      slug: 'longsword-basics',
      title: 'Longsword basics',
      shortDescription: null,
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

let page: OpenedPage;
afterEach(() => page.unmount());

const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
};
const titleBox = () =>
  document.body.querySelector<HTMLInputElement>('[role="dialog"] input[type="text"]')!;
const slugBox = () =>
  document.body.querySelector<HTMLInputElement>('[role="dialog"] #workshop-slug')!;
const sent = (path: string, method: string) =>
  vi.mocked(apiRequest).mock.calls.find(([, p, init]) => p === path && init?.method === method)?.[2]
    ?.body;

describe("a Workshop's link name", () => {
  it('keeps an accented letter of the title as its plain letter', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      [`POST /api/v1/events/${EVENT_ID}/workshops`]: { id: 'w-new' },
    });
    await press('+ New workshop');
    await act(async () => type(titleBox(), 'Épée longue'));

    expect(slugBox().value).toBe('epee-longue');
    await press('Create');
    expect(sent(`/api/v1/events/${EVENT_ID}/workshops`, 'POST')).toMatchObject({
      slug: 'epee-longue',
    });
  });

  it('keeps an accented letter typed in the link-name box', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {});
    await press('+ New workshop');
    await act(async () => type(slugBox(), 'Épée Longue'));

    expect(slugBox().value).toBe('epee-longue');
  });

  it('sends a typed link name without the hyphen still at its end', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      [`POST /api/v1/events/${EVENT_ID}/workshops`]: { id: 'w-new' },
    });
    await press('+ New workshop');
    await act(async () => type(titleBox(), 'Sabre'));
    await act(async () => type(slugBox(), 'sabre-'));

    expect(slugBox().value).toBe('sabre-');
    await press('Create');
    expect(sent(`/api/v1/events/${EVENT_ID}/workshops`, 'POST')).toMatchObject({ slug: 'sabre' });
  });

  it('is fixed once the Workshop exists: a new title leaves it, and the save does not send it', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      'PATCH /api/v1/workshops/w-1': {},
    });
    await press('Edit');

    expect(slugBox().readOnly).toBe(true);
    const hint = document.getElementById(slugBox().getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(
      'The slug stays as it was created, so links already shared keep working.',
    );
    await act(async () => type(titleBox(), 'Longsword for beginners'));
    expect(slugBox().value).toBe('longsword-basics');

    await press('Save');
    const body = sent('/api/v1/workshops/w-1', 'PATCH');
    expect(body).toMatchObject({ title: 'Longsword for beginners' });
    expect(body).not.toHaveProperty('slug');
  });

  it('can still be written on a new Workshop', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {});
    await press('+ New workshop');

    expect(slugBox().readOnly).toBe(false);
    expect(slugBox().hasAttribute('aria-describedby')).toBe(false);
  });
});
