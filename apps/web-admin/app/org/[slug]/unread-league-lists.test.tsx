/**
 * The league pages of a club, each list not read (review of 2026-12-25): they said "none yet" over
 * the failure, and the club asked a league twice, or made a group twice.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { LeagueManageView } from '@/components/league/LeagueManageView';
import { LeagueRequestsPanel } from '@/components/league/LeagueRequestsPanel';
import { FAILED_READ } from './events/[eventId]/archived-page.fixtures';
import { LeagueAttachmentsSection } from './leagues/_components/LeagueAttachmentsSection';
import LeaguesPage from './leagues/page';
import {
  buttons,
  describeUnread,
  openScreen,
  press,
  text,
  type UnreadScreen,
} from './unread-screens.fixtures';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club' }),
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
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const CLUB = '/api/v1/organizations/org-1';
const LEAGUE = {
  ...{ id: 'lg-1', slug: 'coupe', name: 'Coupe de France', season_year: 2027, status: 'published' },
  ...{ description: null, public_visibility: true, org_role: 'owner' },
  ...{ scoring_system: 'house_points', scoring_config: null },
};

// ── The Leagues hub: four lists ─────────────────────────────────────────────
const MEMBERSHIPS = `${CLUB}/league-memberships`;
const MANAGED = `${CLUB}/leagues`;
const REQUESTS = '/api/v1/orgs/org-1/league-requests';
const HUB = { [MEMBERSHIPS]: [], [MANAGED]: [], '/api/v1/leagues': [], [REQUESTS]: [] };

// ── One league's own page ───────────────────────────────────────────────────
const ADMIN_LEAGUE = '/api/v1/admin/leagues/lg-1';
const SYSTEMS = '/api/v1/admin/league-scoring-systems';
const manage = <LeagueManageView leagueId="lg-1" backHref="/" source={{ kind: 'personal' }} />;
const LEAGUE_READS = {
  [ADMIN_LEAGUE]: LEAGUE,
  [`${ADMIN_LEAGUE}/user-roles`]: [],
  [`${ADMIN_LEAGUE}/organization-roles`]: [],
  [`${ADMIN_LEAGUE}/tournament-links`]: [],
  [`${ADMIN_LEAGUE}/groups`]: [],
  [SYSTEMS]: [],
};
const TOURNAMENT_ASKS = `${ADMIN_LEAGUE}/requests?status=requested`;
const CLUB_ASKS = `${ADMIN_LEAGUE}/membership-requests?status=requested`;
const requests = <LeagueRequestsPanel leagueId="lg-1" />;

// ── The Tournaments of this club in one league ──────────────────────────────
const ATTACHED = `${CLUB}/league-attachments?leagueId=lg-1`;
const TOURNAMENTS = `${CLUB}/tournaments`;
const attachments = <LeagueAttachmentsSection orgId="org-1" leagueId="lg-1" />;
const ATTACH_READS = { [ATTACHED]: [], [TOURNAMENTS]: [], '/api/v1/leagues/lg-1/groups': [] };
const LONGSWORD = {
  ...{ id: 't-1', name: 'Longsword Open', weapon: null, entrant_kind: 'individual' },
  ...{ event_id: 'ev1', event_name: 'Lyon Open' },
};

const SCREENS: UnreadScreen[] = [
  {
    name: 'the leagues a club belongs to',
    page: <LeaguesPage />,
    read: MEMBERSHIPS,
    empty: [],
    none: 'does not belong to any leagues yet',
    answer: [LEAGUE],
    shows: 'Coupe de France',
    others: HUB,
  },
  {
    name: 'the leagues a club manages',
    page: <LeaguesPage />,
    read: MANAGED,
    empty: [],
    none: 'does not manage any leagues yet',
    answer: [LEAGUE],
    shows: 'Coupe de France',
    others: HUB,
    open: ['Manage'],
  },
  {
    name: 'the public leagues',
    page: <LeaguesPage />,
    read: '/api/v1/leagues',
    empty: [],
    none: 'No public leagues to display',
    answer: [LEAGUE],
    shows: 'Coupe de France',
    others: HUB,
    open: ['Discover & join'],
  },
  {
    name: 'the Tournaments of a club in a league',
    page: attachments,
    read: ATTACHED,
    empty: [],
    none: 'are attached to this league yet',
    answer: [
      {
        ...{ id: 'a-1', league_id: 'lg-1', tournament_id: 't-1', status: 'approved' },
        ...{ league_groups: null, tournaments: { ...LONGSWORD, events: null } },
      },
    ],
    shows: 'Longsword Open',
    others: ATTACH_READS,
    open: ['Show attached tournaments'],
  },
  {
    name: 'the Tournaments a club may attach to a league',
    page: attachments,
    read: TOURNAMENTS,
    empty: [],
    none: 'has no tournaments to attach yet',
    answer: [LONGSWORD],
    shows: 'Longsword Open',
    others: ATTACH_READS,
    open: ['Show attached tournaments'],
  },
  {
    name: 'the groups of a league',
    page: manage,
    read: `${ADMIN_LEAGUE}/groups`,
    empty: [],
    none: 'No groups yet.',
    answer: [{ id: 'g-1', league_id: 'lg-1', name: 'Women', sort_order: 0 }],
    shows: 'Women',
    others: LEAGUE_READS,
    open: ['Groups'],
  },
  {
    name: 'the Tournaments of a league',
    page: manage,
    read: `${ADMIN_LEAGUE}/tournament-links`,
    empty: [],
    none: 'No tournaments linked to this league.',
    answer: [{ id: 'tl-1', status: 'approved', tournaments: LONGSWORD }],
    shows: 'Longsword Open',
    others: LEAGUE_READS,
    open: ['Tournaments'],
  },
  {
    name: 'the organisations of a league',
    page: manage,
    read: `${ADMIN_LEAGUE}/organization-roles`,
    empty: [],
    none: 'No organizations linked.',
    answer: [{ organizationId: 'org-9', role: 'admin', name: 'Dijon AMHE', slug: 'dijon' }],
    shows: 'Dijon AMHE',
    others: LEAGUE_READS,
    open: ['Admins'],
  },
  {
    name: 'the persons who run a league',
    page: manage,
    read: `${ADMIN_LEAGUE}/user-roles`,
    empty: [],
    none: 'No individual admins.',
    answer: [{ userId: 'u-1', role: 'owner', displayName: 'Ana Roux', email: null }],
    shows: 'Ana Roux',
    others: LEAGUE_READS,
    open: ['Admins'],
  },
  {
    name: 'the Tournaments that ask to enter a league',
    page: requests,
    read: TOURNAMENT_ASKS,
    empty: [],
    none: 'No pending tournament-attach requests.',
    answer: [{ id: 'q-1', status: 'requested', created_at: '', tournaments: LONGSWORD }],
    shows: 'Longsword Open',
    others: { [CLUB_ASKS]: [] },
  },
  {
    name: 'the clubs that ask to enter a league',
    page: requests,
    read: CLUB_ASKS,
    empty: [],
    none: 'No pending join requests.',
    answer: [
      {
        ...{ id: 'q-2', requested_role: 'member', status: 'requested', message: null },
        ...{ requested_at: '2027-01-01T10:00:00Z', organizations: { id: 'o', name: 'Nice AMHE' } },
      },
    ],
    shows: 'Nice AMHE',
    others: { [TOURNAMENT_ASKS]: [] },
    open: ['Org join requests'],
  },
];

describeUnread(SCREENS);

describe('the join requests of a club, not read', () => {
  it('no league is asked again before they are', async () => {
    await openScreen(
      { page: <LeaguesPage />, others: { ...HUB, '/api/v1/leagues': [LEAGUE] } },
      { [REQUESTS]: FAILED_READ },
    );
    await act(async () => buttons('Discover & join')[0]!.click());
    expect(text()).toContain('Coupe de France');
    expect(buttons('Request to join')).toEqual([]);
  });
});

describe('the scoring systems of a league, not read', () => {
  it('leave no form that shows "Custom" for a league on another system', async () => {
    let down = true;
    const house = {
      ...{ id: 's-1', code: 'house_points', name: 'House points', version: '1', is_builtin: true },
      ...{ points_by_rank: {}, tie_breakers: [], description: null },
    };
    await openScreen(
      { page: manage, others: LEAGUE_READS, open: ['Ruleset'] },
      {
        [SYSTEMS]: () => (down ? FAILED_READ : [house]),
        [`${SYSTEMS}/s-1/versions`]: [],
      },
    );
    expect(document.querySelector('select')).toBeNull();
    expect(buttons('Save changes')).toEqual([]);
    down = false;
    await press('Retry');
    expect(document.querySelector('select')?.value).toBe('house_points');
  });
});
