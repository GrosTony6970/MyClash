import { act } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  FAILED_READ,
  FORBIDDEN_READ,
  openEventPage,
  type OpenedPage,
} from '../../archived-page.fixtures';
import { BOUT, boutReads } from './page.fixtures';
import MatchDetailPage from './page';

/**
 * The bout page stays current (UX U15). The organiser has it open while the scorekeeper scores: they had
 * to reload the page to see the next hit.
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

const EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2025', status: 'running' } };
const HITS = '/api/v1/matches/m1/exchanges';
let page: OpenedPage;
// The page's clock alone is false: the page settles on real time.
beforeEach(() => void vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
afterEach(() => {
  page.unmount();
  vi.useRealTimers();
});
const tenSeconds = async () => {
  await act(async () => void vi.advanceTimersByTime(10_000));
  await page.settle();
};
const text = () => document.body.textContent ?? '';

describe('the page of a bout', () => {
  it('shows the next hit while the bout runs, and keeps what it has when a read fails', async () => {
    const reads = boutReads({ ...BOUT, status: 'running', locked_at: null }, null);
    const [first, second] = reads[HITS] as object[];
    const answers = { ...EVENT, ...reads, [HITS]: [first] as unknown };
    page = await openEventPage(<MatchDetailPage />, answers);
    expect(text()).toContain('#1');
    expect(text()).not.toContain('#2');

    page.answer(HITS, [first, second]);
    await tenSeconds();
    expect(text()).toContain('#2');

    page.answer(HITS, FAILED_READ);
    await tenSeconds();
    expect(text()).toContain('#2');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('moves for a scorekeeper, who may read no audit log, and says no forfeit fault of a quiet read', async () => {
    const reads = boutReads({ ...BOUT, status: 'running', locked_at: null }, null);
    const [first, second] = reads[HITS] as object[];
    const audit = '/api/v1/matches/m1/audit-log?limit=50';
    page = await openEventPage(<MatchDetailPage />, {
      ...{ ...EVENT, ...reads, [audit]: FORBIDDEN_READ, [HITS]: [first] as unknown },
    });
    page.answer(HITS, [first, second]);
    page.answer('/api/v1/matches/m1/forfeit', FAILED_READ);
    await tenSeconds();
    expect(text()).toContain('#2');
    expect(text()).not.toContain('Could not read whether this match has a forfeit');
  });

  it('reads a bout that is over once', async () => {
    page = await openEventPage(<MatchDetailPage />, { ...EVENT, ...boutReads(BOUT, null) });
    page.answer(HITS, []);
    await tenSeconds();
    expect(text()).toContain('#1');
  });
});
