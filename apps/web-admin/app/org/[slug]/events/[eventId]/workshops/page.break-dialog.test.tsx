import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, refused, type OpenedPage } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

/**
 * The break dialog of the Workshop schedule. The organiser adds a lunch break and presses Save
 * twice, for the first press shows nothing: two lunch breaks were made. While a press is sent, the
 * dialog says so and its buttons are closed.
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

const LUNCH = {
  id: 'b-1',
  dayIndex: 0,
  startTime: '12:00',
  endTime: '13:00',
  label: 'Lunch',
  color: null,
};
const handle = (name: string) => name;
// The two doors to the dialog, one button each.
vi.mock('./WorkshopScheduleBoard', () => ({
  WorkshopScheduleBoard: ({
    onAddBreak,
    onEditBreak,
  }: {
    onAddBreak: (dayIndex: number) => void;
    onEditBreak: (b: typeof LUNCH) => void;
  }) => (
    <>
      <button type="button" onClick={() => onAddBreak(0)}>
        {handle('add a break')}
      </button>
      <button type="button" onClick={() => onEditBreak(LUNCH)}>
        {handle('edit lunch')}
      </button>
    </>
  ),
}));

const BREAKS = '/api/v1/events/ev1/workshop-breaks';
const READS: Record<string, unknown> = {
  '/api/v1/events/ev1': {
    id: 'ev1',
    status: 'running',
    start_date: '2026-05-01',
    end_date: null,
    timezone: 'Europe/Paris',
  },
  '/api/v1/weapons?active=true': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/organizations/slug/org': { id: 'org-1' },
  '/api/v1/organizations/org-1/venues': [],
  '/api/v1/events/ev1/workshops': [],
  '/api/v1/events/ev1/workshop-instructor-busy': { busy: [] },
  [BREAKS]: [LUNCH],
};
const POST = `POST ${BREAKS}`;
const DELETE = 'DELETE /api/v1/workshop-breaks/b-1';

let page: OpenedPage;
let land: () => void;
afterEach(() => page.unmount());

/** The page, its schedule on screen, and a server that answers `save` when `land` is called. */
const open = async (save: string, answer: unknown) => {
  const landed = new Promise<unknown>((resolve) => (land = () => resolve(answer)));
  page = await openEventPage(<WorkshopsAdminPage />, READS, { [save]: () => landed });
  await press('Workshop schedule');
};
const button = (label: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === label);
const press = async (label: string) => {
  await act(async () => button(label)!.click());
  await page.settle();
};
const finish = async () => {
  await act(async () => land());
  await page.settle();
};
const dialog = () => document.body.querySelector('[role="dialog"]');

describe('the break dialog', () => {
  it('makes one break of two presses on Save, and says that it saves', async () => {
    await open(POST, {});
    await press('add a break');
    const save = button('Save')!;
    await act(async () => save.click());
    await act(async () => save.click());
    expect(save.textContent).toBe('Saving…');
    expect(save.disabled).toBe(true);
    // Closed now, the answer would close the next dialog opened.
    expect(button('Cancel')!.disabled).toBe(true);
    await finish();
    expect(page.writes()).toEqual([POST]);
    expect(dialog()).toBeNull();
  });

  it('sends one delete for two presses on Delete', async () => {
    await open(DELETE, undefined);
    await press('edit lunch');
    const remove = button('Delete')!;
    await act(async () => remove.click());
    await act(async () => remove.click());
    await finish();
    expect(page.writes()).toEqual([DELETE]);
    expect(dialog()).toBeNull();
  });

  it('can save again after a refusal', async () => {
    const failure = {
      ok: false as const,
      kind: 'http' as const,
      status: 409,
      detail: 'A session is there.',
      validationErrors: null,
      code: null,
      details: null,
    };
    await open(POST, refused(failure));
    await press('add a break');
    await press('Save');
    await finish();
    expect(dialog()).not.toBeNull();
    expect(button('Save')!.disabled).toBe(false);
  });
});
