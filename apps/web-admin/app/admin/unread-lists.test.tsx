/**
 * A platform list that could not be read (review of 2026-12-25). Each screen said what failed, and
 * under it "there is none yet": no League, no weapon, a queue of 0. So each screen here opens on a
 * failed read, and the sentence for an empty list must not be there. Then Retry brings the rows.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  FAILED_READ,
  openEventPage,
  type,
  type OpenedPage,
} from '../org/[slug]/events/[eventId]/archived-page.fixtures';
import ClubsPage from './clubs/page';
import FightersPage from './fighters/page';
import HemaRatingsPage from './hema-ratings/page';
import ReviewQueuePage from './review-queue/page';
import * as Lists from './unread-lists.fixtures';
import { AccountsPanel } from './users/AccountsPanel';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'x1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin',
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

const { AT, buttons, debounce, SCREENS, t, words } = Lists;
const { CLUB, CLUBS, CLUB_REQUESTS, MERGES, PERSONS, QUEUE, QUEUED, SYNCS, TRACKED } = Lists;

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

const text = () => document.body.textContent ?? '';
const press = (label: string) => Lists.press(opened!, label);

describe.each(SCREENS)('$name', ({ page, read, full, none, others, row, empty, zero, open }) => {
  it('not read: says so with a Retry, and never that there is none', async () => {
    let down = true;
    const answers = { ...others, [read]: () => (down ? FAILED_READ : full) };
    opened = await openEventPage(page, answers);
    await open?.(opened);

    expect(text()).not.toContain(empty);
    if (zero) expect(text()).not.toContain(zero);
    expect(buttons('Retry')).toHaveLength(1);

    down = false;
    await press('Retry');
    expect(text()).toContain(row);
    expect(buttons('Retry')).toHaveLength(0);
  });

  it('read, and empty: says that there is none', async () => {
    opened = await openEventPage(page, { ...others, [read]: none });
    await open?.(opened);

    expect(text()).toContain(empty);
    if (zero) expect(text()).toContain(zero);
    expect(buttons('Retry')).toHaveLength(0);
  });
});

describe('a list on screen whose next read fails', () => {
  it('keeps the accounts, and says that the read failed', async () => {
    let down = false;
    const USERS = '/api/v1/admin/users?scope=platform&page=1&perPage=50';
    const answer = { users: [{ id: 'u1', email: 'ana@example.test' }], total: 1 };
    opened = await openEventPage(
      <AccountsPanel tab="platform" refreshKey={0} />,
      { [USERS]: () => (down ? FAILED_READ : answer) },
      { 'PATCH /api/v1/admin/users/u1/disable': {} },
    );
    down = true;
    await press(words.users.actions.disable);
    const yes = [...document.querySelectorAll('[role="dialog"] button')].pop();
    await act(async () => (yes as HTMLButtonElement).click());
    await opened.settle();

    expect(text()).toContain(words.users.loadError);
    expect(text()).toContain('ana@example.test');
  });

  it('keeps the tracked Fighters through a failed read of the sync wait', async () => {
    let down = false;
    const row = { ...(SCREENS.find((s) => s.read === TRACKED)!.full as object[])[0] };
    opened = await openEventPage(
      <HemaRatingsPage />,
      { [TRACKED]: () => (down ? FAILED_READ : [row]) },
      { 'POST /api/v1/admin/hema-ratings/fighters/gp1/refresh': {} },
    );
    down = true;
    await press('↻');

    expect(opened.writes()).toContain('POST /api/v1/admin/hema-ratings/fighters/gp1/refresh');
    expect(text()).toContain('Léa Martin');
  });
});

describe('what a failed read must not invite', () => {
  it('no new club while the clubs are not read', async () => {
    let down = true;
    opened = await openEventPage(<ClubsPage />, {
      [CLUBS]: () => (down ? FAILED_READ : [CLUB]),
      [CLUB_REQUESTS]: [],
    });
    const create = () => buttons(`+ ${words.clubs.create}`)[0]!;
    expect(create().disabled).toBe(true);
    down = false;
    await press('Retry');
    expect(create().disabled).toBe(false);
  });

  it('no new club from a profile whose club search failed', async () => {
    let down = true;
    opened = await openEventPage(<FightersPage />, {
      ...{ [PERSONS]: [], [MERGES]: [] },
      '/api/v1/clubs?q=lyon&searchAbv=true': () => (down ? FAILED_READ : [CLUB]),
    });
    await debounce();
    await press(words.globalProfiles.tabs.create);
    const box = [...document.querySelectorAll('input')].find(
      (input) => input.placeholder === words.globalProfiles.clubSearchPlaceholder,
    )!;
    await act(async () => type(box, 'lyon'));
    await opened.settle();

    expect(text()).toContain(words.globalProfiles.clubSearchError);
    expect(buttons(words.globalProfiles.clubCreateFromSearch)).toHaveLength(0);

    down = false;
    await press('Retry');
    expect(text()).toContain('Lyon Blades');
    expect(buttons(words.globalProfiles.clubCreateFromSearch)).toHaveLength(1);
  });
});

describe('the numbers on the tabs of the review queue', () => {
  it('not read: says so, beside a list that was', async () => {
    let reads = 0;
    // The list is read first, the numbers second.
    opened = await openEventPage(<ReviewQueuePage />, {
      [QUEUE]: () => (++reads === 2 ? FAILED_READ : [QUEUED]),
    });
    expect(text()).toContain('Lyon Blades');
    expect(text()).toContain(words.reviewQueue.countsLoadError);

    await press('Retry');
    expect(text()).not.toContain(words.reviewQueue.countsLoadError);
    expect(text()).toContain(t('admin.reviewQueue.pendingBadge', { count: 1 }));
  });
});

describe('the syncs with HEMA Ratings, after a failed read', () => {
  it('are read again when the drawer is opened again', async () => {
    let down = true;
    opened = await openEventPage(<HemaRatingsPage />, {
      [TRACKED]: [],
      [SYNCS]: () => (down ? FAILED_READ : [{ id: 's1', syncedAt: AT, fighterCount: 77 }]),
    });
    await press(words.hemaRatings.syncHistory);
    await press(words.hemaRatings.close);
    down = false;
    await press(words.hemaRatings.syncHistory);
    expect(text()).toContain(`77 ${words.hemaRatings.fightersLabel}`);
  });
});
