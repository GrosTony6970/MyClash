// @vitest-environment jsdom
import { act, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { EmailChangeSection } from '../src/components/account/EmailChangeSection';
import type * as WorkshopBooking from '../src/components/me/workshop-booking';
import { I18nProvider } from '../src/i18n/I18nProvider';
import EventFeedbackPage from './e/[eventSlug]/feedback/page';
import EventPassPage from './e/[eventSlug]/pass/page';
import PersonalTournamentPage from './me/events/[eventSlug]/t/[tournamentSlug]/page';
import HubWorkshopsPage from './me/events/[eventSlug]/workshops/page';
import LeagueDetailClient from './me/leagues/[slug]/LeagueDetailClient';
import { PersonalSpaceDashboard } from './me/PersonalSpaceDashboard';
import {
  answer,
  closeProfile,
  DASHBOARD,
  dashboardOf,
  openProfile,
  page as profilePage,
  type as typeIn,
} from './profile/fighter/fighter-profile-page.fixtures';
import { InsightCard } from './profile/fighter/InsightCard';

/**
 * The screens drawn in the browser, over one read that fails: each says what it could not read, with
 * Try again, and never what an empty answer would say. Then the read comes, and the screen works.
 */
const API = 'http://api.test';
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'fal', tournamentSlug: 'longsword', slug: 'national' }),
  usePathname: () => '/e/fal',
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => null }));
vi.mock('@/components/me/DashboardToday', () => ({ DashboardToday: () => null }));
vi.mock('@/components/me/hooks', () => ({
  useMyEvents: () => ({
    events: [
      {
        event: { id: 'ev-1', slug: 'fal', name: 'FAL', timezone: 'Europe/Paris' },
        tournaments: [],
        refereeOf: [],
        workshopsTeaching: [],
      },
    ],
    loading: false,
    error: false,
    signedOut: false,
    retry: () => undefined,
  }),
}));
vi.mock('@/components/me/use-my-schedule', () => ({
  useMySchedule: () => ({ schedule: null, state: 'ready', refresh: () => {}, retry: () => {} }),
}));
vi.mock('@/components/me/workshop-booking', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkshopBooking>()),
  bookingsOf: () => new Map([['s-1', 'confirmed']]),
}));

const WORKSHOP = {
  id: 'w-1',
  slug: 'messer',
  title: 'Messer',
  instructors: [],
  sessions: [
    {
      id: 's-1',
      startsAt: '2026-01-01T10:00:00Z',
      endsAt: '2026-01-01T11:00:00Z',
      venue: null,
      area: null,
      capacity: null,
      confirmedCount: 1,
    },
  ],
};
const LEAGUES = {
  fighterId: 'f-1',
  leagues: [
    {
      leagueId: 'l-1',
      leagueName: 'National',
      leagueSlug: 'national',
      seasonYear: 2026,
      groups: [{ groupKey: 'longsword' }, { groupKey: 'sabre' }],
    },
  ],
};
const ranked = (name: string) => ({
  rows: [{ id: name, fighter_id: name, rank: 1, global_persons: { display_name: name } }],
});
const PERSONAL_SPACE = {
  user: { id: 'u-1', email: 'lea@example.test' },
  profiles: { globalPerson: null, claimedPersons: [] },
  commitments: { refereeAssignments: [], workshopEnrollments: [] },
  counts: { claimedPersons: 0, events: 0, refereeAssignments: 0, workshopEnrollments: 0 },
  claimable: [],
};
const TOURNAMENT = {
  tournament: { id: 't-1', name: 'Longsword Open', rulesetCode: 'TF_v1', status: 'draft' },
  pools: [],
  bracketSlots: [],
  seatedEntrantIds: [],
};
const FOUND = [{ id: 'gp-1', slug: 'lea', display_name: 'Léa Probe' }];

let host: HTMLDivElement;
let root: Root;
/** What each address answers; one that is not here answers an empty list. */
let routes: Map<string, () => Response>;
const refuse = () => new Response('{}', { status: 503 });
const give = (body: unknown) => () => Response.json(body);
/** The API answers "nothing" with an empty body, not with the word null. */
const nothing = () => new Response('', { status: 200 });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.history.replaceState(null, '', '/e/fal');
  routes = new Map();
  vi.stubGlobal('fetch', async (input: string) => {
    const path = input.replace(API, '').split('?')[0]!;
    return (routes.get(path) ?? give([]))();
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const pause = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const open = async (screen: ReactElement) => {
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>{screen as ReactNode}</ToastProvider>
      </I18nProvider>,
    ),
  );
  await pause(0);
};
const said = () => host.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name);
const press = async (name: string) => {
  await act(async () => button(name)!.click());
  await pause(0);
};
const search = async (words: string) => {
  typeIn(host.querySelector<HTMLInputElement>('input[type="search"]')!, words);
  await pause(300);
};

interface Row {
  screen: () => ReactElement;
  /** The other reads of the screen. */
  others?: [string, unknown][];
  /** The read that fails, then what it answers. */
  read: string;
  then: () => Response;
  /** What the screen says of the failure, what it must never say of it, and what the read brings. */
  failure: string;
  never: string[];
  brings: string;
}

const SCREENS: [string, Row][] = [
  [
    'the send of an Event feedback',
    {
      screen: () => <EventFeedbackPage />,
      read: '/api/v1/events/fal',
      then: give({ id: 'ev-1' }),
      failure: 'This event could not be loaded',
      never: [],
      brings: 'Send',
    },
  ],
  [
    "her page of a Tournament (a failed read is not 'not found')",
    {
      screen: () => <PersonalTournamentPage />,
      read: '/api/v1/events/fal/tournaments/longsword/standings',
      then: give(TOURNAMENT),
      failure: "This tournament couldn't be loaded",
      never: ['not found', 'not involved'],
      brings: 'Longsword Open',
    },
  ],
  [
    'her insight',
    {
      screen: () => <InsightCard apiUrl={API} />,
      read: '/api/v1/me/insight',
      then: give({ content: 'Insight text', status: 'published', generatedAt: 'x' }),
      failure: 'Your insight could not be loaded.',
      never: ['Generate insight'],
      brings: 'Insight text',
    },
  ],
  [
    'her insight, when there is none',
    {
      screen: () => <InsightCard apiUrl={API} />,
      read: '/api/v1/me/insight',
      then: nothing,
      failure: 'Your insight could not be loaded.',
      never: ['Generate insight'],
      brings: 'Generate insight',
    },
  ],
  [
    'a waiting change of email',
    {
      screen: () => <EmailChangeSection apiUrl={API} email="lea@example.test" hasPassword />,
      read: '/api/v1/persons/me/email-change',
      then: give({ newEmail: 'new@example.test', expiresAt: 'x' }),
      failure: 'We could not check if an email change is waiting.',
      never: ['Change email'],
      brings: 'new@example.test',
    },
  ],
  [
    'no waiting change of email',
    {
      screen: () => <EmailChangeSection apiUrl={API} email="lea@example.test" hasPassword />,
      read: '/api/v1/persons/me/email-change',
      then: nothing,
      failure: 'We could not check if an email change is waiting.',
      never: ['Change email'],
      brings: 'Change email',
    },
  ],
  [
    'the ranking of a League',
    {
      screen: () => <LeagueDetailClient />,
      others: [['/api/v1/me/leagues', LEAGUES]],
      read: '/api/v1/leagues/l-1/standings',
      then: give(ranked('Ada')),
      failure: 'Could not load this ranking.',
      never: ['Loading'],
      brings: 'Ada',
    },
  ],
  [
    'her rating of a Workshop',
    {
      screen: () => <HubWorkshopsPage />,
      others: [['/api/v1/events/fal/public-workshops', [WORKSHOP]]],
      read: '/api/v1/workshops/w-1/my-feedback',
      then: give({ rating: 4, comment: 'Clear and kind' }),
      failure: 'Your rating could not be loaded.',
      never: ['Submit rating'],
      brings: 'Clear and kind',
    },
  ],
  [
    'her rating of a Workshop, when there is none',
    {
      screen: () => <HubWorkshopsPage />,
      others: [['/api/v1/events/fal/public-workshops', [WORKSHOP]]],
      read: '/api/v1/workshops/w-1/my-feedback',
      then: nothing,
      failure: 'Your rating could not be loaded.',
      never: ['Submit rating'],
      brings: 'Submit rating',
    },
  ],
];

describe.each(SCREENS)('%s', (_what, row) => {
  it('says that it was not read, then works after Try again', async () => {
    for (const [path, body] of row.others ?? []) routes.set(path, give(body));
    routes.set(row.read, refuse);
    await open(row.screen());
    expect(said()).toContain(row.failure);
    for (const words of row.never) expect(said()).not.toContain(words);

    routes.set(row.read, row.then);
    await press('Try again');
    expect(said()).not.toContain(row.failure);
    expect(said()).toContain(row.brings);
  });
});

describe('a pass that came by email', () => {
  const DEAD = 'This link is no longer valid.';
  const UNREAD = 'We could not check this pass just now.';
  beforeEach(() => window.history.replaceState(null, '', '/e/fal/pass?t=tok'));

  it('is not called dead by an outage: its code stays, and the check can be tried again', async () => {
    routes.set('/api/v1/event-passes/tok', refuse);
    await open(<EventPassPage />);
    expect(said()).toContain(UNREAD);
    expect(said()).not.toContain(DEAD);
    expect(host.querySelector('svg')).not.toBeNull();

    routes.set(
      '/api/v1/event-passes/tok',
      give({ givenName: 'Léa', familyName: 'Probe', eventName: 'FAL' }),
    );
    await press('Try again');
    expect(said()).toContain('Léa Probe');
    expect(said()).not.toContain(UNREAD);
  });

  it('is called dead when the server says so', async () => {
    routes.set('/api/v1/event-passes/tok', () => new Response('{}', { status: 404 }));
    await open(<EventPassPage />);
    expect(said()).toContain(DEAD);
    expect(said()).not.toContain(UNREAD);
  });
});

describe('the search of her own profile', () => {
  const NONE = 'No matching profile yet.';

  it('that failed says so, never "no matching profile"', async () => {
    routes.set('/api/v1/me/personal-space', give(PERSONAL_SPACE));
    routes.set('/api/v1/me/global-person-search', refuse);
    await open(<PersonalSpaceDashboard />);
    await search('probe');
    expect(said()).toContain('The search did not work.');
    expect(said()).not.toContain(NONE);

    routes.set('/api/v1/me/global-person-search', give(FOUND));
    await press('Try again');
    await pause(300);
    expect(said()).toContain('Léa Probe');
    expect(said()).not.toContain('The search did not work.');

    routes.set('/api/v1/me/global-person-search', give([]));
    await search('nobody');
    expect(said()).toContain(NONE);
  });
});

describe('the ranking of a League, on a change of category', () => {
  it('never shows the rows of one category under another', async () => {
    routes.set('/api/v1/me/leagues', give(LEAGUES));
    routes.set('/api/v1/leagues/l-1/standings', give(ranked('Ada')));
    await open(<LeagueDetailClient />);
    expect(said()).toContain('Ada');

    routes.set('/api/v1/leagues/l-1/standings', refuse);
    await act(async () => host.querySelectorAll<HTMLButtonElement>('[role="tab"]')[1]!.click());
    await pause(0);
    expect(said()).toContain('Could not load this ranking.');
    expect(said()).not.toContain('Ada');
  });
});

describe('the search of a club on the Fighter profile', () => {
  const CLUBS = 'GET /api/v1/clubs?q=lyon&searchAbv=true';
  const type = async (words: string) => {
    const box = document.querySelector<HTMLInputElement>(
      'input[role="combobox"][aria-label="Main club"]',
    )!;
    act(() => box.focus());
    typeIn(box, words);
    await pause(300);
  };
  afterEach(closeProfile);

  it('that failed says so and offers no "Create"; one that finds nothing offers it', async () => {
    const answers = {
      [DASHBOARD]: answer(200, dashboardOf()),
      [CLUBS]: answer(503, {}),
      'GET /api/v1/clubs?q=lyons&searchAbv=true': answer(200, []),
    };
    await openProfile(answers);
    await type('lyon');
    expect(profilePage()).toContain('The club search did not work.');
    expect(profilePage()).not.toContain('Create “lyon”');
    expect(profilePage()).not.toContain('No clubs match');

    await type('lyons');
    expect(profilePage()).toContain('Create “lyons”');
    expect(profilePage()).not.toContain('The club search did not work.');
  });
});
