import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, refused, type OpenedPage } from '../archived-page.fixtures';
import PersonsPage from './page';

/**
 * Marie drags Ana to the end of the waiting list, and the server stops half-way. The places are
 * written one by one, so the stored order is neither the old one nor hers. The page kept the old
 * one on screen: it reads the list again, and the error stays.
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

const person = (id: string, givenName: string) => ({
  id,
  givenName,
  familyName: 'Test',
  clubId: null,
  clubLabel: null,
  claimStatus: 'unclaimed',
  globalPersonId: null,
});
const waiting = (who: string, waitlistPosition: number) => ({
  id: `r-${who}`,
  personId: `p-${who}`,
  tournamentId: 't-1',
  tournamentName: 'Longsword Open',
  status: 'waitlist',
  entryStatus: 'waitlist',
  seed: null,
  waitlistPosition,
});
const BEFORE = [waiting('ana', 1), waiting('ben', 2), waiting('cy', 3)];
/** Ben's place was written, and the next one was not. */
const HALF_WAY = [waiting('ana', 1), waiting('ben', 4), waiting('cy', 3)];
const REORDER = 'PATCH /api/v1/tournaments/t-1/waitlist/reorder';

const queue = () =>
  [...document.body.querySelectorAll('tbody tr')].map((row) =>
    [...row.querySelectorAll('td')].slice(0, 2).map((cell) => cell.textContent?.replace('⋮⋮', '')),
  );
const rowOf = (name: string) =>
  [...document.body.querySelectorAll('tbody tr')].find((row) => row.textContent?.includes(name))!;

let page: OpenedPage;
afterEach(() => page.unmount());

describe('a new order of the waiting list that the server refuses', () => {
  it('shows the order as stored, and the error stays on screen', async () => {
    let stored = BEFORE;
    page = await openEventPage(
      <PersonsPage />,
      {
        '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'published' },
        '/api/v1/events/ev1/persons': [
          person('p-ana', 'Ana'),
          person('p-ben', 'Ben'),
          person('p-cy', 'Cy'),
        ],
        '/api/v1/events/ev1/registrations': () => stored,
        '/api/v1/events/ev1/tournaments': [{ id: 't-1', name: 'Longsword Open', color: null }],
        '/api/v1/events/ev1/referees': [],
        '/api/v1/events/ev1/instructors': [],
        '/api/v1/events/ev1/presentation-texts': [],
      },
      {
        [REORDER]: () => {
          stored = HALF_WAY;
          return refused({
            ok: false,
            kind: 'http',
            status: 500,
            detail: null,
            validationErrors: null,
            code: null,
            details: null,
          });
        },
      },
    );
    const tab = [...document.body.querySelectorAll('button')].find(
      (button) => button.textContent === 'Waiting list',
    )!;
    await act(async () => tab.click());
    expect(queue()).toEqual([
      ['1', 'TEST Ana'],
      ['2', 'TEST Ben'],
      ['3', 'TEST Cy'],
    ]);

    await act(async () => rowOf('Ana').dispatchEvent(new Event('dragstart', { bubbles: true })));
    await act(async () => rowOf('Cy').dispatchEvent(new Event('drop', { bubbles: true })));
    await page.settle();

    expect(page.writes()).toEqual([REORDER]);
    expect(queue()).toEqual([
      ['1', 'TEST Ana'],
      ['3', 'TEST Cy'],
      ['4', 'TEST Ben'],
    ]);
    expect(document.body.textContent).toContain('Reorder failed');
  });
});
