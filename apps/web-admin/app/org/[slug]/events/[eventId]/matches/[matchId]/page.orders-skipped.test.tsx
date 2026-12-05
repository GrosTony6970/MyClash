import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { BOUT, SUMMARY, boutReads } from './page.fixtures';
import MatchDetailPage from './page';

/**
 * "Started without declared orders" (slice 5; ruling 1257, recon Call 14): one quiet line on the
 * organiser's bout page when a tablet pressed "Start without orders". The mark is the bout row's
 * `orders_skipped_at`; the summary never carries it, so a page that read it there would never
 * show the line.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', matchId: 'm1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/matches/m1',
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

const RUNNING_EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2025', status: 'running' } };
const SKIPPED = { ...BOUT, orders_skipped_at: '2026-10-01T09:58:00Z' };

let page: OpenedPage;
afterEach(() => page.unmount());

/** The page's text, the bout row read as `bout`. */
async function textOf(bout: object, locale: 'en' | 'fr' = 'en'): Promise<string> {
  const reads = { ...RUNNING_EVENT, ...boutReads(bout, null) };
  page = await openEventPage(<MatchDetailPage />, reads, {}, { locale });
  return document.body.textContent ?? '';
}

describe("the organiser's mark of a Start without orders", () => {
  it('shows the line when the bout row carries the mark', async () => {
    expect(SUMMARY).not.toHaveProperty('orders_skipped_at');
    expect(await textOf(SKIPPED)).toContain('Started without declared orders');
  });

  it('says it in French', async () => {
    expect(await textOf(SKIPPED, 'fr')).toContain('Commencé sans ordres déclarés');
  });

  it('shows nothing when the mark is null', async () => {
    const text = await textOf({ ...BOUT, orders_skipped_at: null });
    expect(text).not.toContain('Started without declared orders');
    expect(text).not.toContain('startedWithoutOrders');
  });

  it('shows nothing when the row has no mark (an API of before slice 5)', async () => {
    const text = await textOf(BOUT);
    expect(text).not.toContain('Started without declared orders');
    expect(text).not.toContain('startedWithoutOrders');
  });
});
