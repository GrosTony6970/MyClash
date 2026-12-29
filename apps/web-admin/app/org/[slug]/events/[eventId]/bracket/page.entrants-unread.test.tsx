import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { FAILED_READ, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import { UNFOUGHT_BRACKET, bracketReads } from './page.archived.fixtures';
import BracketPage from './page';

/** The panel that puts a Fighter on a place said there was nobody to put: its list was not read. */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/bracket',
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

const ENTRANTS = '/api/v1/tournaments/t1/registrations';
const NOBODY = 'No registered fighters';

let page: OpenedPage;
afterEach(() => page.unmount());

const panel = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;

async function openPanel(entrants: (all: unknown) => unknown) {
  const reads = bracketReads({ t1: UNFOUGHT_BRACKET });
  page = await openEventPage(<BracketPage />, {
    ...reads,
    '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'published' },
    [ENTRANTS]: entrants(reads[ENTRANTS]),
  });
  await act(async () =>
    document.body
      .querySelector<HTMLButtonElement>('button[aria-label="Change this slot"]')!
      .click(),
  );
}

describe('the entrants of a bracket place', () => {
  it('not read: says so in place of "nobody", and Retry brings them', async () => {
    let down = true;
    await openPanel((all) => () => (down ? FAILED_READ : all));
    expect(panel().textContent).toContain('Could not load the entrants.');
    expect(panel().textContent).not.toContain(NOBODY);

    down = false;
    const retry = [...panel().querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await page.settle();
    expect(panel().textContent).toContain('Dee');
    expect(panel().textContent).not.toContain('Could not load');
  });

  it('read, and empty: says there is nobody', async () => {
    await openPanel(() => []);
    expect(panel().textContent).toContain(NOBODY);
  });
});
