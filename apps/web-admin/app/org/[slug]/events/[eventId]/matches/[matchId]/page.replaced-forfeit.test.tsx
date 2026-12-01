import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { BOUT, FORFEIT_RECORD, boutReads } from './page.fixtures';
import MatchDetailPage from './page';

/**
 * Ruling 1215. Paul did not show and a reserve took his place: his forfeit is closed. The bout page
 * shows it, to be voided, and says the match stays as it is; the reserve is forfeited beside it. A
 * live record still hides the form.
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
const record = (replaced_at: string | null) => ({
  ...FORFEIT_RECORD,
  forfeiting_score: 0,
  opponent_score: 7,
  replaced_at,
});
const open = (replacedAt: string | null, locale?: 'fr') =>
  openEventPage(
    <MatchDetailPage />,
    { ...RUNNING_EVENT, ...boutReads({ ...BOUT, status: 'running' }, record(replacedAt)) },
    {},
    locale ? { locale } : {},
  );
const buttons = () =>
  [...document.body.querySelectorAll('button')].map((button) => button.textContent?.trim());
const text = () => document.body.textContent ?? '';

let page: OpenedPage;
afterEach(() => page.unmount());

describe('a forfeit a reserve closed, on the bout page', () => {
  it('is shown to be voided, without its score, and the reserve can be forfeited', async () => {
    page = await open('2026-11-30T10:00:00Z');

    expect(text()).toContain('A reserve replaced the fighter who forfeited this match');
    expect(text()).toContain('so the match stays as it is');
    expect(text()).not.toContain('This match already has a forfeit or override');
    expect(text()).not.toContain('Only one can be on record at a time');
    expect(text()).not.toContain('0–7');
    expect(buttons()).toContain('Void this record');
    expect(buttons()).toContain('Record forfeit');
  });

  it('says so in French', async () => {
    page = await open('2026-11-30T10:00:00Z', 'fr');

    expect(text()).toContain('Un remplaçant a pris la place du combattant déclaré forfait');
  });

  it('a live record is the one result: no form beside it', async () => {
    page = await open(null);

    expect(text()).toContain('This match already has a forfeit or override');
    expect(text()).toContain('0–7');
    expect(buttons()).toContain('Void this record');
    expect(buttons()).not.toContain('Record forfeit');
  });
});
