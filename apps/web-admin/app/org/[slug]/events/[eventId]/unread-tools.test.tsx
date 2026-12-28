/**
 * The tool pages of an Event, each list not read (review of 2026-12-25): they said "none yet" over
 * the failure.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import ArchivePage from './archive/page';
import { EVENTS_READ, FAILED_READ, type } from './archived-page.fixtures';
import EventArmouryPage from './armoury/page';
import EventClubsPage from './clubs/page';
import CompensationPlansPage from './compensation/plan/page';
import EventNotificationsPage from './notifications/page';
import PenaltyReviewsPage from './penalties/page';
import EventStaffPage from './staff/page';
import BrandingEditorPage from './theme/page';
import {
  buttons,
  describeUnread,
  openScreen,
  press,
  text,
  type UnreadScreen,
} from '../../unread-screens.fixtures';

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
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const EVENT = '/api/v1/events/ev1';
const EVENT_READ = { [EVENT]: { id: 'ev1', slug: 'open', name: 'Open', status: 'published' } };
const TOURNAMENTS = `${EVENT}/tournaments`;
const LONGSWORD = { id: 't-1', name: 'Longsword', status: 'draft' };
const PLANS = '/api/v1/compensation-plans';
const PLAN = {
  ...{ id: 'plan-1', organizationId: 'org-1', name: 'Club rates', description: null },
  ...{ builtIn: false, publicVisibility: false, createdAt: '', roleRates: [], tiers: [] },
};
const PERSONS = `${EVENT}/persons`;
const BROADCASTS = `${EVENT}/notifications/broadcasts`;
const ANA = { id: 'p-1', givenName: 'Ana', familyName: 'Roux', email: 'a@b.test', clubLabel: null };
const REVIEWS = '/api/v1/tournaments/t-1/penalty-reviews';
const REVIEW = {
  ...{ id: 'rv-1', tournament_id: 't-1', registration_id: 'r-1', status: 'pending' },
  ...{ review_type: 'second_black_card', black_card_count: 2, created_at: '', reviewed_at: null },
};
const PENALTY_READS = {
  ...EVENT_READ,
  [TOURNAMENTS]: [LONGSWORD],
  [`${EVENT}/registrations`]: [{ id: 'r-1', personId: 'p-1', tournamentId: 't-1' }],
  [PERSONS]: [ANA],
  [REVIEWS]: [],
};
const ACCOUNTS = `${EVENT}/staff-accounts`;
const PISTES = `${EVENT}/lices`;
const LEA = {
  ...{ id: 'acc-1', display_name: 'Léa', username: 'lea', status: 'active', role: 'scoring' },
  liceIds: ['L1'],
};
const POOLS = '/api/v1/tournaments/tt-1/pools-with-matches';
const TEAMS = [
  { id: 'team-1', name: 'Lyon A', size: 3 },
  { id: 'team-2', name: 'Dijon B', size: 3 },
];
const STOCK = [{ name: 'Longsword', count: 9 }];

const SCREENS: UnreadScreen[] = [
  {
    name: 'the pay plans of a club',
    page: <CompensationPlansPage />,
    read: PLANS,
    empty: [],
    none: 'No custom plans yet.',
    answer: [PLAN],
    shows: 'Club rates',
    others: { ...EVENT_READ, [`${EVENT}/referee-skills`]: [] },
    closed: '+ New plan',
  },
  {
    name: 'the messages already sent',
    page: <EventNotificationsPage />,
    read: BROADCASTS,
    empty: [],
    none: 'No broadcasts sent yet.',
    answer: [
      {
        ...{ id: 'b-1', severity: 'info', targetType: 'all', title: 'Lunch is served' },
        ...{ body: 'Hall B', recipientCount: 12, createdAt: '' },
      },
    ],
    shows: 'Lunch is served',
    others: { ...EVENT_READ, [PERSONS]: [] },
  },
  {
    name: 'the people a message may go to',
    page: <EventNotificationsPage />,
    read: PERSONS,
    empty: [],
    none: 'No people match this search.',
    answer: [ANA],
    shows: 'Ana Roux',
    others: { ...EVENT_READ, [BROADCASTS]: [] },
    open: ['Specific people'],
  },
  {
    name: 'the disqualifications that wait, one Tournament not read',
    page: <PenaltyReviewsPage />,
    read: REVIEWS,
    empty: [],
    none: 'Pending reviews (0)',
    answer: [REVIEW],
    shows: 'Ana Roux',
    others: PENALTY_READS,
  },
  {
    name: 'the disqualifications that wait, the Tournaments not read',
    page: <PenaltyReviewsPage />,
    read: TOURNAMENTS,
    empty: [],
    none: 'Pending reviews (0)',
    answer: [LONGSWORD],
    shows: 'Ana Roux',
    others: { ...PENALTY_READS, [REVIEWS]: [REVIEW] },
  },
  {
    name: 'the staff accounts',
    page: <EventStaffPage />,
    read: ACCOUNTS,
    empty: [],
    none: 'No scoring accounts yet.',
    answer: [LEA],
    shows: 'Léa',
    others: { ...EVENT_READ, [PISTES]: [{ id: 'L1', name: 'Piste 1' }] },
  },
  {
    name: 'the clubs of an Event',
    page: <EventClubsPage />,
    read: `${EVENT}/clubs?scope=event`,
    empty: [],
    none: 'No clubs found.',
    answer: [
      {
        ...{ id: 'c-1', name: 'Lyon AMHE', abbreviation: null, city: null, country_code: null },
        ...{ logo_url: null, unverified: null, eventFighterCount: 0, fighters: [] },
      },
    ],
    shows: 'Lyon AMHE',
    others: EVENT_READ,
  },
  {
    name: 'the bouts an Armoury call may take',
    page: <EventArmouryPage />,
    read: POOLS,
    empty: [],
    none: 'No bout is ready for a call',
    answer: [
      {
        poolId: 'p1',
        matches: [
          {
            ...{ id: 'm1', status: 'scheduled', roundCode: 'LSW-M1' },
            ...{ red_team_id: 'team-1', blue_team_id: 'team-2' },
          },
        ],
      },
    ],
    shows: 'Lyon A – Dijon B',
    others: {
      ...EVENT_READ,
      [TOURNAMENTS]: [
        {
          ...{ id: 'tt-1', name: 'Team Mixed', status: 'draft', color: 'red' },
          ...{ entrant_kind: 'team', team_default_size: 3, armoury: STOCK },
        },
      ],
      '/api/v1/tournaments/tt-1/armoury': { stock: STOCK, calls: [], teams: TEAMS },
      '/api/v1/tournaments/tt-1/bracket': null,
    },
  },
];

describeUnread(SCREENS);

describe('a search of the clubs that failed', () => {
  it('leaves none of the clubs of the last one', async () => {
    const lyon = {
      ...{ id: 'c-1', name: 'Lyon AMHE', abbreviation: null, city: null, country_code: null },
      ...{ logo_url: null, unverified: null, eventFighterCount: 0, fighters: [] },
    };
    await openScreen(
      { page: <EventClubsPage />, others: EVENT_READ },
      { [`${EVENT}/clubs?scope=event`]: [lyon], [`${EVENT}/clubs?scope=all`]: FAILED_READ },
    );
    expect(text()).toContain('Lyon AMHE');
    await press('All clubs');
    expect(text()).not.toContain('Lyon AMHE');
    expect(text()).not.toContain('No clubs found.');
    expect(buttons('Retry')).toHaveLength(1);
  });
});

describe('the referee roles of an Event, not read', () => {
  it('are said not to be, in the rates of a pay plan', async () => {
    let down = true;
    const role = { id: 'head', name: 'Head referee', isSystem: true, sortOrder: 0 };
    await openScreen(
      {
        page: <CompensationPlansPage />,
        others: { ...EVENT_READ, [PLANS]: [PLAN] },
        open: ['Edit'],
      },
      { [`${EVENT}/referee-skills`]: () => (down ? FAILED_READ : [role]) },
    );
    expect(text()).toContain('Could not load the referee roles of this event.');
    down = false;
    await press('Retry');
    expect(text()).toContain('Head referee');
  });
});

describe('the pistes of an Event, not read', () => {
  it('are said not to be, and no display address is built on an id', async () => {
    let down = true;
    await openScreen(
      { page: <EventStaffPage />, others: { ...EVENT_READ, [ACCOUNTS]: [LEA] } },
      { [PISTES]: () => (down ? FAILED_READ : [{ id: 'L1', name: 'Piste 1' }]) },
    );
    expect(text()).toContain('Léa');
    expect(text()).toContain('Could not load the pistes');
    expect(text()).not.toContain('External display URLs');
    expect(document.querySelector('input[type="checkbox"]')).toBeNull();
    down = false;
    await press('Retry');
    expect(document.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(document.body.innerHTML).toContain('/lice/Piste%201/display');
  });
});

describe('the pictures of an Event, not read', () => {
  it.each([[EVENT], [`${EVENT}/theme`]])('%s: no "Upload" as if there were none', async (read) => {
    const picture = 'https://cdn.test/logo.png';
    const others = {
      [EVENT]: { id: 'ev1', name: 'Open', status: 'published', logo_url: picture },
      [`${EVENT}/theme`]: { logoUrl: picture, heroImageUrl: null },
    };
    let down = true;
    await openScreen(
      { page: <BrandingEditorPage />, others: { [EVENTS_READ]: [others[EVENT]] } },
      { ...others, [read!]: () => (down ? FAILED_READ : others[read as keyof typeof others]) },
    );
    expect(buttons('Upload')).toEqual([]);
    down = false;
    await press('Retry');
    expect(buttons('Replace logo')).toHaveLength(1);
  });
});

describe('the Tournaments of an Event, not read, on its archive page', () => {
  it('leave no empty picker, and no link to the archive of none', async () => {
    let down = true;
    await openScreen(
      { page: <ArchivePage />, others: EVENT_READ },
      { [TOURNAMENTS]: () => (down ? FAILED_READ : [LONGSWORD]) },
    );
    const pick = () => document.querySelector<HTMLSelectElement>('select')!;
    const picker = () => document.querySelector('select[aria-label="Tournament"]');
    const archive = () =>
      [...document.querySelectorAll('a')].find((a) => a.textContent === 'Download archive');
    await act(async () => type(pick(), 'tournament'));
    expect(picker()).toBeNull();
    expect(archive()).toBeUndefined();
    down = false;
    await press('Retry');
    expect(picker()?.textContent).toContain('Longsword');
    expect(archive()?.getAttribute('href')).toContain('/tournaments/t-1/archive');
  });
});
