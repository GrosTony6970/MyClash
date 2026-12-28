/**
 * The pages of a club, each list not read (review of 2026-12-25): they said "none yet, create one"
 * over the failure, and the club got its venue or its Event twice.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  EVENTS_READ,
  FAILED_READ,
  ORG_READ,
  type,
} from './events/[eventId]/archived-page.fixtures';
import NewEventPage from './events/new/page';
import EventsPage from './events/page';
import DashboardPage from './page';
import PenaltyRulesetsPage from './rulesets/penalty/page';
import ScoringRulesetsPage from './rulesets/scoring/page';
import MembersPage from './settings/page';
import VenuesPage from './venues/page';
import {
  buttons,
  describeUnread,
  openScreen,
  press,
  settle,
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
const VENUES = `${CLUB}/venues`;
const DELETIONS = `${CLUB}/deletion-requests?status=pending`;
const EVENT = {
  ...{ id: 'ev1', slug: 'open', name: 'Lyon Open', status: 'published', event_kind: 'standard' },
  ...{ start_date: '2027-05-22', end_date: '2027-05-23', city: 'Lyon', country: 'FR' },
};
const HALL = {
  ...{ id: 'v-1', organization_id: 'org-1', name: 'Grande halle', address: null, sort_order: 0 },
  ...{ hosts_tournament: true, hosts_workshop: false },
  ...{ venue_areas: [], venue_lices: [], events: [] },
};
const RULESET = {
  ...{ id: 'r-1', code: 'house', version: '1.0.0', name: 'House rules', description: null },
  ...{ owner_organization_id: 'org-1', public_visibility: false, lineage: null },
};
const SCREENS: UnreadScreen[] = [
  {
    name: 'the Events of a club',
    page: <EventsPage />,
    read: EVENTS_READ,
    empty: [],
    none: 'Create your first event',
    answer: [EVENT],
    shows: 'Lyon Open',
    others: { [VENUES]: [], [DELETIONS]: [] },
  },
  {
    name: 'the venues of a club',
    page: <VenuesPage />,
    read: VENUES,
    empty: [],
    none: 'No venues yet',
    answer: [HALL],
    shows: 'Grande halle',
    closed: '+ New venue',
  },
  {
    name: 'the Events in the window of a venue',
    page: <VenuesPage />,
    read: EVENTS_READ,
    empty: [],
    none: 'No events yet.',
    answer: [EVENT],
    shows: 'Lyon Open',
    others: { [VENUES]: [HALL] },
    open: ['Edit'],
  },
  {
    name: 'the scoring rulesets of a club',
    page: <ScoringRulesetsPage />,
    read: `${CLUB}/custom-rulesets`,
    empty: [],
    none: "hasn't created any rulesets yet",
    answer: [{ ...RULESET, status: 'published', is_system: false, base_code: null }],
    shows: 'House rules',
  },
  {
    name: 'the penalty rulesets of a club',
    page: <PenaltyRulesetsPage />,
    read: `${CLUB}/penalty-rulesets`,
    empty: [],
    none: "hasn't created any rulesets yet",
    answer: [{ ...RULESET, built_in: false, accumulation_scope: 'match' }],
    shows: 'House rules',
  },
];

describeUnread(SCREENS);

describe('the ruleset pages, when the club itself is not read', () => {
  it.each([
    ['scoring', <ScoringRulesetsPage key="s" />, `${CLUB}/custom-rulesets`],
    ['penalty', <PenaltyRulesetsPage key="p" />, `${CLUB}/penalty-rulesets`],
  ])('%s: it does not load for ever, and Retry reads it', async (_name, page, read) => {
    let down = true;
    await openScreen(
      { page },
      { [ORG_READ]: () => (down ? FAILED_READ : { id: 'org-1', name: 'Club' }), [read]: [] },
    );
    expect(text()).not.toContain('Loading');
    expect(text()).not.toContain('any rulesets yet');
    down = false;
    await press('Retry');
    expect(text()).toContain('any rulesets yet');
  });
});

describe('the deletion requests of a club, not read', () => {
  const played = { ...EVENT, has_recorded_results: true };

  it('no Event may be deleted, or asked to be, before they are', async () => {
    let down = true;
    await openScreen(
      { page: <EventsPage />, others: { [EVENTS_READ]: [played], [VENUES]: [] } },
      {
        [DELETIONS]: () =>
          down ? FAILED_READ : [{ id: 'd-1', targetType: 'event', targetId: 'ev1' }],
      },
    );
    expect(text()).toContain('The deletion requests of your organization could not be loaded.');
    expect(buttons('Request deletion')).toEqual([]);
    down = false;
    await press('Retry');
    expect(buttons('Request deletion')).toEqual([]);
    expect(buttons('Cancel request')).toHaveLength(1);
  });
});

describe('the venues of the club, not read, in the edit window of an Event', () => {
  it('are said not to be: the window hid their part, as for a club with none', async () => {
    let down = true;
    await openScreen(
      { page: <EventsPage />, others: { [EVENTS_READ]: [EVENT], [DELETIONS]: [] }, open: ['Edit'] },
      { [VENUES]: () => (down ? FAILED_READ : [HALL]), '/api/v1/events/ev1/venues': [] },
    );
    expect(text()).toContain('The venues of this event could not be loaded.');
    down = false;
    await press('Retry');
    expect(text()).toContain('Grande halle');
  });
});

describe('the venues in the wizard of a new Event, not read', () => {
  const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
  const EMPTY = 'No venues in this organization yet';

  it('says so on both tabs of the step, and offers the venues once Retry reads them', async () => {
    let down = true;
    await openScreen({ page: <NewEventPage /> }, { [VENUES]: () => (down ? FAILED_READ : [HALL]) });
    const tap = async (target: HTMLElement) => {
      await act(async () => target.click());
      await settle();
    };
    act(() => type(byId<HTMLInputElement>('wizard-event-name'), 'Open 2027'));
    await tap(byId('wizard-start-date'));
    await tap(buttons('10')[0]!);
    await tap(byId('wizard-end-date'));
    await tap(buttons('12')[0]!);
    await tap(document.querySelector<HTMLElement>('[data-testid="wizard-next"]')!);

    // The step opens on "Create new venue": said there too, before the hall is made twice.
    expect(byId('wizard-venue-name')).not.toBeNull();
    expect(buttons('Retry')).toHaveLength(1);
    await tap(buttons('Pick existing venue')[0]!);
    expect(text()).not.toContain(EMPTY);
    expect(buttons('Retry')).toHaveLength(1);

    down = false;
    await press('Retry');
    expect(text()).toContain('Grande halle');
    expect(buttons('Retry')).toEqual([]);
  });
});

describe('the figures of a club, not read', () => {
  const STATS = `${CLUB}/dashboard-stats`;
  const figures = () =>
    [...document.querySelectorAll('.font-display.text-3xl')].map((value) => value.textContent);

  it('are dashes, never zeros, and come with Retry', async () => {
    let down = true;
    const stats = {
      ...{ eventsTotal: 4, upcomingEvents: 1, tournamentsTotal: 9 },
      ...{ fighterParticipations: 120, refereeParticipations: 14 },
    };
    await openScreen({ page: <DashboardPage /> }, { [STATS]: () => (down ? FAILED_READ : stats) });
    expect(figures()).toEqual(['—', '—', '—', '—', '—']);
    down = false;
    await press('Retry');
    expect(figures()).toEqual(['4', '1', '9', '120', '14']);
  });
});

describe('the members of a club, not read', () => {
  it('are said not to be loaded, in the place of an empty table', async () => {
    let down = true;
    const ana = { userId: 'u-1', role: 'admin', createdAt: '', name: 'Ana Roux', email: null };
    await openScreen(
      { page: <MembersPage /> },
      { [`${CLUB}/members`]: () => (down ? FAILED_READ : [ana]) },
    );
    expect(document.querySelector('table')).toBeNull();
    expect(text()).toContain('Could not load the members.');
    down = false;
    await press('Retry');
    expect(text()).toContain('Ana Roux');
  });
});
