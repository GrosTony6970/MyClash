/** What `unread-pages.fixtures.tsx` has no shape for: a name, a search, a switch, a failed re-read. */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { FAILED_READ, openEventPage, type, type OpenedPage } from './archived-page.fixtures';
import EventDetailPage from './page';
import { StandingsTab } from './pools/_tabs/StandingsTab';
import RefereesPage from './referees/page';
import SwissPage from './swiss/page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const EV = '/api/v1/events/ev1';
const EVENT = {
  ...{ id: 'ev1', name: 'Open', status: 'published', timezone: 'Europe/Paris' },
  ...{ start_date: '2027-01-09', end_date: '2027-01-09' },
};

let page: OpenedPage;
afterEach(() => page.unmount());

const text = () => document.body.textContent!;
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;
async function press(label: string) {
  await act(async () => button(label).click());
  await page.settle();
}

describe('the name of an Event whose numbers were not read', () => {
  const HUB = {
    ...{ [`${EV}/tournaments`]: [], [`${EV}/dashboard-stats`]: FAILED_READ },
    ...{ [`${EV}/readiness`]: FAILED_READ, [`${EV}/ai-usage`]: FAILED_READ },
    '/api/v1/organizations/org-1/ai-settings': null,
  };

  it("is taken from the club's Event list, in place of a grey bar that never ends", async () => {
    page = await openEventPage(<EventDetailPage />, { [EV]: EVENT, ...HUB });
    expect(document.querySelector('h1')?.textContent).toBe('Open');
    expect(document.querySelector('[aria-label^="Loading"]')).toBeNull();
  });

  it('is the word "Event" when no list knows it', async () => {
    page = await openEventPage(<EventDetailPage />, { [EV]: FAILED_READ, ...HUB });
    expect(document.querySelector('h1')?.textContent).toBe('Event');
  });
});

describe('the Referees page', () => {
  const READS = {
    [EV]: EVENT,
    [`${EV}/tournaments`]: [],
    [`${EV}/referee-skills`]: [],
    [`${EV}/referees`]: [],
    [`${EV}/referee-qualifications`]: [],
    [`${EV}/lices`]: [],
    [`${EV}/programme`]: FAILED_READ,
    [`${EV}/pool-assignment-settings`]: {},
  };
  const BOARD = {
    ...{ roles: [], pools: [], unscheduledPools: [], candidates: [], missingSlots: [] },
    ...{ locked: false, conflicts: [], capacityWarnings: [], deadEndSlots: [] },
  };
  const NO_POOLS = 'Nothing scheduled yet.';

  it('says that the board was not read, never that there is nothing to staff', async () => {
    window.location.hash = 'assignments';
    let down = true;
    page = await openEventPage(<RefereesPage />, {
      ...READS,
      [`${EV}/referee-assignment-board`]: () => (down ? FAILED_READ : BOARD),
    });
    expect(text()).toContain('Could not load referee assignments.');
    expect(text()).not.toContain(NO_POOLS);
    down = false;
    await press('Retry');
    expect(text()).toContain(NO_POOLS);
    expect(text()).not.toContain('Could not load');
  });

  it('says that a search failed, and clears the names of the last word', async () => {
    window.location.hash = 'referees';
    const lookup = (q: string) => `${EV}/persons/lookup${q && `?q=${q}`}`;
    page = await openEventPage(<RefereesPage />, {
      ...READS,
      [lookup('')]: [{ id: 'p1', given_name: 'Zoe', family_name: 'Petit' }],
      [lookup('Ana')]: FAILED_READ,
    });
    const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    await act(async () => field.focus());
    await page.settle();
    expect(text()).toContain('Zoe Petit');
    act(() => type(field, 'Ana'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await page.settle();
    expect(text()).toContain('Could not search the participants.');
    expect(text()).not.toContain('Zoe Petit');
  });
});

describe('a Swiss phase that was not read', () => {
  const format_json = withCard(DEFAULT_FORMAT, 'swiss-single');
  const VIEW = {
    ...{ phaseId: null, config: null, registeredCount: 1, ratingCoverage: null },
    ...{ recommendedRoundCount: 4, entrants: [], rounds: [] },
  };

  it('shows no form filled from the Tournament before: its Save would write it here', async () => {
    window.location.hash = '';
    page = await openEventPage(<SwissPage />, {
      [EV]: EVENT,
      [`${EV}/tournaments`]: [
        { id: 't1', name: 'Longsword', format_json },
        { id: 't2', name: 'Rapier', format_json },
      ],
      '/api/v1/tournaments/t1/swiss-admin': VIEW,
      '/api/v1/tournaments/t2/swiss-admin': FAILED_READ,
    });
    expect(button('Generate Swiss phase')).toBeDefined();
    await press('Rapier');
    expect(text()).toContain('Could not load the Swiss phase.');
    expect(button('Generate Swiss phase')).toBeUndefined();
  });
});

describe('the Pool standings on screen', () => {
  it('stay when the next read fails', async () => {
    window.location.hash = '';
    const read = '/api/v1/tournaments/t1/pool-standings?mode=overall';
    const row = { displayName: 'Ana Roux', rank: 1, entrantId: 's1', stats: {}, status: 'in' };
    let down = false;
    page = await openEventPage(<StandingsTab tournamentId="t1" poolPhaseId="ph1" teams={false} />, {
      ...{ [EV]: EVENT, '/api/v1/tournaments/t1/bracket': null },
      [read]: () => (down ? FAILED_READ : { columns: [], rows: [row], cut: null }),
    });
    expect(text()).toContain('Ana Roux');
    down = true;
    await press('Refresh');
    expect(text()).toContain('Ana Roux');
  });
});
