import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { MatchesTab } from './MatchesTab';

/**
 * The bouts tab of a Tournament of two pool rounds (S2 part 2, Task 16). The read sends the Pools of
 * every round; the tab lists those of the round the page shows, Pool A in round 1, Pool B in 2.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('./build-scoring-href', () => ({
  buildMatchScoringHref: () => '#scoring',
  STAFF_APP_PREFIX: '',
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const pool = (name: string, round?: number) => ({
  poolId: `pool-${name}`,
  poolName: name,
  ...(round === undefined ? {} : { round }),
  referees: [],
  liceNames: [],
  matches: [],
});

const READS = {
  '/api/v1/tournaments/t-1/pools-with-matches': [pool('Pool A', 1), pool('Pool B', 2)],
  '/api/v1/tournaments/t-1': {},
  '/api/v1/events/ev1/lices': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/tournaments/t-1/pool-match-role-config': { roles: [] },
};

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(round?: number, reads: Record<string, unknown> = READS) {
  page = await openEventPage(
    <MatchesTab
      tournamentId="t-1"
      poolPhaseId="phase-2"
      {...(round === undefined ? {} : { round })}
      slug="org"
      eventId="ev1"
      isReadOnly={false}
    />,
    reads,
  );
}

describe('the bouts tab of a Tournament of two pool rounds', () => {
  it('round 2 lists its own Pools only', async () => {
    await open(2);
    expect(document.body.textContent).toContain('Pool B');
    expect(document.body.textContent).not.toContain('Pool A');
  });

  it('no round named: round 1, and a Pool that names no round reads as round 1', async () => {
    await open(undefined, {
      ...READS,
      '/api/v1/tournaments/t-1/pools-with-matches': [pool('Pool A'), pool('Pool B', 2)],
    });
    expect(document.body.textContent).toContain('Pool A');
    expect(document.body.textContent).not.toContain('Pool B');
  });
});
