import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../../archived-page.fixtures';
import { TOURNAMENT_READS, TOURNAMENT_ROW } from '../../[tournamentId]/settings/page.fixtures';
import { control } from '../../[tournamentId]/settings/page.rules.fixtures';
import { Step3MatchRules } from './Step3MatchRules';

/**
 * Step 3's point cap goes up to 100 (rulings 1237, 1285): a relay of 6 Fighters at 10 points each
 * needs 60, and the box used to stop at 50.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=3'),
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

let page: OpenedPage;
afterEach(() => page.unmount());

describe("the wizard's point cap", () => {
  it('stops at 100', async () => {
    page = await openEventPage(
      <Step3MatchRules
        tournamentId="t-1"
        onFinish={async () => {}}
        onBack={() => {}}
        readOnly={false}
      />,
      { ...TOURNAMENT_READS, '/api/v1/tournaments/t-1': TOURNAMENT_ROW },
    );
    expect(control('Point cap').getAttribute('max')).toBe('100');
  });
});
