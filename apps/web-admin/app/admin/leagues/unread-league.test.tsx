/**
 * What the League pages could not read (review of 2026-12-25). The French League has an owner, a
 * member club, a group "Women" and a linked Tournament. On a failed read its page said "no owner",
 * "no group" and so on, with the box to add one: a second group "Women". And a search for an account
 * that failed said "no account matches".
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { en } from '@myclash/i18n';
import {
  FAILED_READ,
  openEventPage,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import EditLeaguePage from './[id]/edit/page';
import NewLeaguePage from './new/page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'lg1' }),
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
vi.mock('./[id]/edit/LeagueFreshnessBadge', () => ({ LeagueFreshnessBadge: () => null }));
vi.mock('./[id]/edit/RecomputePreflight', () => ({ RecomputePreflight: () => null }));
vi.mock('../../../src/components/league/LeagueRequestsPanel', () => ({
  LeagueRequestsPanel: () => null,
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const edit = en.admin.leagues.editPage;
const LEAGUE = {
  ...{ id: 'lg1', slug: 'fr', name: 'French League', description: null, season_year: 2026 },
  ...{ status: 'draft', public_visibility: false, logo_url: null, scoring_config: null },
  scoring_system: 'house_points@2.0.0',
};
const BASE = '/api/v1/admin/leagues/lg1';
const TOURNAMENTS = '/api/v1/events/ev1/tournaments';
const EVENTS = { '/api/v1/events?status=all': [{ id: 'ev1', name: 'Spring Cup', slug: 'cup' }] };
const READS = {
  ...EVENTS,
  '/api/v1/admin/leagues?scope=platform': [LEAGUE],
  '/api/v1/admin/league-scoring-systems': [],
  '/api/v1/admin/organizations?excludePlatform=true': [
    { id: 'o2', name: 'Paris HEMA', slug: 'paris' },
  ],
  [`${BASE}/user-roles`]: [
    { userId: 'u1', role: 'owner', displayName: 'Ana Roux', email: null, organizations: [] },
  ],
  [`${BASE}/organization-roles`]: [
    { organizationId: 'o1', role: 'member', name: 'Lyon HEMA', slug: 'lyon' },
  ],
  [`${BASE}/groups`]: [{ id: 'g1', league_id: 'lg1', name: 'Women', sort_order: 0 }],
  [`${BASE}/tournament-links`]: [
    { id: 'l1', status: 'approved', group_id: null, tournaments: { id: 't1', name: 'Sabre Open' } },
  ],
};

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

/** The panel of the page under this title. */
const panel = (heading: string) =>
  [...document.querySelectorAll('section')].find(
    (section) => section.querySelector('h2')?.textContent === heading,
  )!;
const buttons = (label: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].filter((button) => button.textContent === label);
async function press(label: string, within?: ParentNode) {
  await act(async () => buttons(label, within)[0]!.click());
  await opened!.settle();
}

const PANELS = [
  {
    ...{ list: 'owners', read: 'user-roles', row: 'Ana Roux', words: edit.owners },
    add: () => panel(edit.owners.heading).querySelector('input[type="search"]'),
  },
  {
    ...{ list: 'member clubs', read: 'organization-roles', row: 'Lyon HEMA', words: edit.orgs },
    add: () => buttons('Paris HEMA')[0],
  },
  {
    ...{ list: 'groups', read: 'groups', row: 'Women', words: edit.groups },
    // A name is typed: the button is closed on an empty box whatever was read.
    add: () => buttons(edit.groups.addButton).find((button) => !button.disabled),
  },
  {
    ...{ list: 'Tournaments', read: 'tournament-links', row: 'Sabre Open' },
    words: edit.tournaments,
    add: () => panel(edit.tournaments.heading).querySelector('input[type="search"]'),
  },
];

describe.each(PANELS)('the $list of a League', ({ read, row, words, add }) => {
  const typeGroup = () =>
    act(async () =>
      type(
        document.querySelector<HTMLInputElement>(
          `input[placeholder="${edit.groups.newNamePlaceholder}"]`,
        )!,
        'Open',
      ),
    );

  it('not read: says so with a Retry, and offers to add none', async () => {
    let down = true;
    const path = `${BASE}/${read}`;
    const answer = READS[path as keyof typeof READS];
    opened = await openEventPage(<EditLeaguePage />, {
      ...READS,
      [path]: () => (down ? FAILED_READ : answer),
    });
    await typeGroup();
    expect(panel(words.heading).textContent).not.toContain(words.empty);
    expect(add()).toBeFalsy();
    expect(buttons('Retry', panel(words.heading))).toHaveLength(1);

    down = false;
    await press('Retry', panel(words.heading));
    expect(panel(words.heading).textContent).toContain(row);
    expect(add()).toBeTruthy();
    expect(buttons('Retry')).toHaveLength(0);
  });

  it('read, and empty: says that there is none', async () => {
    opened = await openEventPage(<EditLeaguePage />, { ...READS, [`${BASE}/${read}`]: [] });
    await typeGroup();
    expect(panel(words.heading).textContent).toContain(words.empty);
    expect(add()).toBeTruthy();
  });
});

describe('the scoring system of a League', () => {
  it('is the one it has when the list of systems was not read', async () => {
    opened = await openEventPage(<EditLeaguePage />, {
      ...READS,
      '/api/v1/admin/league-scoring-systems': FAILED_READ,
    });
    const picker = [...document.querySelectorAll('select')].find((select) =>
      [...select.options].some((option) => option.value === 'custom'),
    )!;
    expect(picker.value).toBe('house_points');
  });
});

const PAGES = [
  {
    ...{ name: 'the edit page', page: <EditLeaguePage />, reads: READS },
    placeholder: edit.owners.searchPlaceholder,
    ...{ noAccount: edit.owners.searchEmpty, noTournament: edit.tournaments.noTournaments },
  },
  {
    ...{ name: 'the create page', page: <NewLeaguePage /> },
    reads: { ...EVENTS, '/api/v1/admin/organizations?perPage=200&excludePlatform=true': [] },
    placeholder: en.admin.adminLeagues.userSearchPlaceholder,
    noAccount: en.admin.adminLeagues.userSearchEmpty,
    noTournament: en.admin.adminLeagues.noTournaments,
  },
];

describe.each(PAGES)(
  '$name of a League',
  ({ page, reads, placeholder, noAccount, noTournament }) => {
    /** The search waits a moment after the last key. */
    const debounce = async () => {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
      await opened!.settle();
    };

    async function search(answer: () => Response) {
      opened = await openEventPage(page, reads);
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => answer()),
      );
      const box = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!;
      await act(async () => type(box, 'zoe'));
      await debounce();
    }
    const found = (users: object[]) => new Response(JSON.stringify({ users }), { status: 200 });

    it('an account search that failed says so, and Retry searches again', async () => {
      let down = true;
      await search(() =>
        down
          ? new Response('{}', { status: 500 })
          : found([{ id: 'u9', email: 'zoe@example.test', display_name: 'Zoé Roux' }]),
      );
      expect(document.body.textContent).toContain(
        en.admin.organizations.detail.accountSearchFailed,
      );
      expect(document.body.textContent).not.toContain(noAccount);

      down = false;
      await press('Retry');
      await debounce();
      expect(document.body.textContent).toContain('zoe@example.test');
      expect(buttons('Retry')).toHaveLength(0);
    });

    it('an account search that found nobody says so', async () => {
      await search(() => found([]));
      expect(document.body.textContent).toContain(noAccount);
      expect(buttons('Retry')).toHaveLength(0);
    });

    it('the Tournaments of an Event that were not read are not "none"', async () => {
      let down = true;
      opened = await openEventPage(page, {
        ...reads,
        [TOURNAMENTS]: () =>
          down ? FAILED_READ : [{ id: 't9', name: 'Longsword Open', weapon: null, status: null }],
      });
      await press('Spring Cup+');
      expect(document.body.textContent).not.toContain(noTournament);

      down = false;
      await press('Retry');
      expect(document.body.textContent).toContain('Longsword Open');
    });

    it('an Event with no Tournament says so', async () => {
      opened = await openEventPage(page, { ...reads, [TOURNAMENTS]: [] });
      await press('Spring Cup+');
      expect(document.body.textContent).toContain(noTournament);
    });
  },
);
