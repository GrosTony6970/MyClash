import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * The organiser makes "Dagger intro" with a session and a logo, and the logo is refused: too big. The
 * Workshop and its session are saved, and the form stays open. Pressing Save again made the Workshop a
 * second time (refused: its link name was taken), or the session a second time.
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
const STAGE_LOGO = 'Stage logo';
// The cropper draws on a canvas, which jsdom has not: its result is handed over by a button.
vi.mock('./WorkshopLogoField', () => ({
  WorkshopLogoField: ({ onStage }: { onStage: (blob: Blob, url: string) => void }) => (
    <button type="button" onClick={() => onStage(new Blob(['x']), 'blob:logo')}>
      {STAGE_LOGO}
    </button>
  ),
}));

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
  [`/api/v1/events/${EVENT_ID}/workshops`]: [],
  [`/api/v1/events/${EVENT_ID}/workshop-breaks`]: [],
};

let page: OpenedPage;
afterEach(() => page.unmount());

const press = async (label: string) => {
  const button = [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
};
const box = (selector: string) =>
  document.body.querySelector<HTMLInputElement>(`[role="dialog"] ${selector}`)!;

describe('a refused logo', () => {
  it('leaves the form on the Workshop it made: a second save makes nothing twice', async () => {
    page = await openEventPage(<WorkshopsAdminPage />, READS, {
      [`POST /api/v1/events/${EVENT_ID}/workshops`]: { id: 'w-new' },
      'POST /api/v1/workshops/w-new/sessions': { id: 's-new' },
      'PATCH /api/v1/workshops/w-new': {},
      // No answer seeded for the logo: it is refused.
    });
    await press('+ New workshop');
    await act(async () => type(box('input[type="text"]'), 'Dagger intro'));
    await act(async () => type(box('[aria-label="Day (optional)"]'), '2026-05-02'));
    const start = box('[aria-label="Start time"]');
    await act(async () => type(start, '10:00'));
    await act(async () => start.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
    await press(STAGE_LOGO);
    await press('Create');
    const first = page.writes();
    expect(first).toEqual([
      `POST /api/v1/events/${EVENT_ID}/workshops`,
      'POST /api/v1/workshops/w-new/sessions',
      'POST /api/v1/workshops/w-new/logo',
    ]);

    await press('Save');
    expect(page.writes().slice(first.length)).toEqual([
      'PATCH /api/v1/workshops/w-new',
      'POST /api/v1/workshops/w-new/logo',
    ]);
  });
});
