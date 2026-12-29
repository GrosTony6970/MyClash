import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { FAILED_READ, openEventPage, type, type OpenedPage } from '../archived-page.fixtures';
import PersonsPage from './page';

/**
 * Marie adds Ana, who has a profile, from Lyon, a club MyClash knows. Both searches fail. The window
 * showed no profile, and one row under the club: "Create new club". She made Ana and Lyon twice.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/persons',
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

const clubs = (q: string) => `/api/v1/clubs?q=${q}&searchAbv=true`;
const PROFILES = '/api/v1/global-persons?q=Ana';
const ANA = {
  ...{ id: 'p1', givenName: 'Ana', familyName: 'Roux', email: null, clubId: null },
  ...{ clubLabel: null, claimStatus: 'unclaimed', hemaRatingsId: null, globalPersonId: null },
};
const READS = {
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'running' },
  '/api/v1/events/ev1/persons': [ANA],
  '/api/v1/events/ev1/registrations': [],
  '/api/v1/events/ev1/tournaments': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/events/ev1/presentation-texts': [],
};
const LYON = [{ id: 'c1', name: 'Lyon Escrime', abbreviation: null }];

let page: OpenedPage;
afterEach(() => page.unmount());

const dialog = () => document.body.querySelector('[role="dialog"]')!;
const said = () => dialog().querySelector('[role="alert"]')?.textContent ?? null;
const createRow = () => dialog().querySelector('[data-testid="new-club-create-row"]');
const searches = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="search"]')];

async function press(label: string, within: Element = document.body) {
  const button = [...within.querySelectorAll('button')].find((b) =>
    b.textContent?.trim().startsWith(label),
  );
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await page.settle();
}
/** Types in a search field, and waits for its quarter of a second. */
async function look(field: HTMLInputElement, words: string) {
  act(() => type(field, words));
  await answered();
}
async function answered() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await page.settle();
}

/** The Add window, with a server that fails until `heal`. */
async function openAdd(path: string, answer: unknown) {
  let down = true;
  const reads = { ...READS, [clubs('Paris')]: [], [path]: () => (down ? FAILED_READ : answer) };
  page = await openEventPage(<PersonsPage />, reads);
  await act(async () =>
    document.body.querySelector<HTMLButtonElement>('[data-testid="persons-add"]')!.click(),
  );
  return { heal: () => (down = false) };
}

describe('a search of the Add window that failed', () => {
  it('the profiles: says so, and Retry finds her', async () => {
    const { heal } = await openAdd(PROFILES, [
      { id: 'g1', display_name: 'Ana Roux', given_name: 'Ana', family_name: 'Roux', clubs: null },
    ]);
    await look(searches()[0]!, 'Ana');
    expect(said()).toContain('The profiles could not be searched.');

    heal();
    await press('Retry', dialog());
    await answered();
    expect(said()).toBeNull();
    await press('Ana Roux', dialog());
    expect(dialog().textContent).toContain('Linked to global profile');
  });

  it('the clubs: offers no new club, and Retry finds the one there is', async () => {
    const { heal } = await openAdd(clubs('Lyon'), LYON);
    await look(searches()[1]!, 'Lyon');
    expect(said()).toContain('The clubs could not be searched.');
    expect(createRow()).toBeNull();

    heal();
    await press('Retry', dialog());
    await answered();
    expect(said()).toBeNull();
    expect(dialog().textContent).toContain('Lyon Escrime');
    expect(createRow()).not.toBeNull();
  });

  it('the clubs: no row of the last search stays under the new words', async () => {
    await openAdd(clubs('Lyon'), LYON);
    await look(searches()[1]!, 'Paris');
    expect(createRow()?.textContent).toContain('Paris');
    await look(searches()[1]!, 'Lyon');
    expect(createRow()).toBeNull();
  });

  it('offers no new club before the answer, and Enter does not send the form without one', async () => {
    await openAdd(clubs('Lyon'), LYON);
    act(() => type(searches()[1]!, 'Lyon'));
    expect(createRow()).toBeNull();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => void searches()[1]!.dispatchEvent(enter));
    expect(enter.defaultPrevented).toBe(true);
  });

  it('the Edit window says it too', async () => {
    let down = true;
    page = await openEventPage(<PersonsPage />, {
      ...READS,
      [clubs('Lyon')]: () => (down ? FAILED_READ : LYON),
    });
    await press('ROUX Ana');
    await look(searches()[0]!, 'Lyon');
    expect(said()).toContain('The clubs could not be searched.');
    down = false;
    await press('Retry', dialog());
    await answered();
    expect(dialog().textContent).toContain('Lyon Escrime');
  });
});
