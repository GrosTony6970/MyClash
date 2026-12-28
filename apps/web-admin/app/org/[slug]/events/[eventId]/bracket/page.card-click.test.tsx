import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openArchivedPage, type OpenedPage } from '../archived-page.fixtures';
import { UNFOUGHT_BRACKET, bracketReads } from './page.archived.fixtures';
import BracketPage from './page';

/**
 * A click on a bout's card opens the bout's window, as its pencil does; "Score" is a link of its own
 * to the scoring pad, and the window leads to the bout's page (ruling 1881).
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/bracket',
  useSearchParams: () => new URLSearchParams('tournamentId=t1'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());

it('opens the window of the bout, with a link to its page, and keeps the pad one press away', async () => {
  page = await openArchivedPage(<BracketPage />, bracketReads({ t1: UNFOUGHT_BRACKET }));
  const card = document.body.querySelector<HTMLElement>('[data-bracket-slot-id="s1"]')!;
  const links = (within: ParentNode) =>
    [...within.querySelectorAll('a')].map((a) => a.getAttribute('href')!);

  const [pad, ...others] = links(card);
  expect(others).toEqual([]);
  const { pathname, searchParams } = new URL(pad!, 'http://admin.test');
  expect(pathname).toBe('/staff/matches/m1');
  expect(searchParams.get('externalDisplay')).toBe('/display/m1');
  expect(searchParams.get('return')).toBe(window.location.href);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();

  await act(async () => card.querySelector<HTMLElement>('[role="button"]')!.click());
  await page.settle();

  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(links(dialog)).toEqual(['/org/org/events/ev1/matches/m1']);
});
