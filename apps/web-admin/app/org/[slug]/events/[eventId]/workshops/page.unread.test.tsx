/**
 * The Workshops page, a read of its own refused (review of 2026-12-25). A toast went by, then the
 * page said "No workshops yet", "No enrollments yet", or sent the organiser to add a venue the club has.
 */
import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  buttons,
  describeUnread,
  openScreen,
  press,
  text,
  type UnreadScreen,
} from '../../../unread-screens.fixtures';
import { FAILED_READ } from '../archived-page.fixtures';
import WorkshopsAdminPage from './page';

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

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});

const EVENT = '/api/v1/events/ev1';
const WORKSHOPS = `${EVENT}/workshops`;
const INSTRUCTORS = `${EVENT}/instructors`;
const VENUES = '/api/v1/organizations/org-1/venues';
const ROSTER = '/api/v1/workshop-sessions/s-1/roster';
const HALL = { id: 'v-1', name: 'Grande halle', hosts_workshop: true, venue_areas: null };
const DAGGER = {
  ...{ id: 'w-1', slug: 'dagger', title: 'Dagger intro', category: null, level: null },
  ...{ weapon: null, language: 'en', capacity: 2, durationMinutes: 60, status: 'published' },
  ...{ color: null, coverImageUrl: null, venueId: null, venue: null, instructors: [] },
  sessions: [
    {
      ...{ id: 's-1', startsAt: '2027-05-22T08:00:00Z', endsAt: '2027-05-22T09:00:00Z' },
      ...{ locationLabel: null, venueId: 'v-1', areaId: null, area: null },
      ...{ venue: { id: 'v-1', name: 'Grande halle' }, capacity: 2, confirmedCount: 1 },
      status: 'scheduled',
    },
  ],
};
const ANA = {
  ...{ id: 'e-1', status: 'confirmed', waitlistPosition: null, enrolledAt: '', guest: false },
  ...{ personId: 'p-1', global_person_id: null },
  persons: { id: 'p-1', givenName: 'Ana', familyName: 'Roux', clubs: null },
};
const READS = {
  [EVENT]: {
    ...{ id: 'ev1', name: 'Open', status: 'published', timezone: 'Europe/Paris' },
    ...{ start_date: '2027-05-22', end_date: '2027-05-22' },
  },
  '/api/v1/weapons?active=true': [],
  [`${EVENT}/workshop-breaks`]: [],
  [`${EVENT}/workshop-instructor-busy`]: { busy: [] },
  [`${EVENT}/persons`]: [],
  '/api/v1/workshops/w-1': { descriptionMd: null },
  [INSTRUCTORS]: [],
  [VENUES]: [HALL],
  [WORKSHOPS]: [DAGGER],
};
/** The button of the only session of the list. */
const ROSTER_BUTTON = 'Roster';

const page = <WorkshopsAdminPage />;
const SCREENS: UnreadScreen[] = [
  {
    name: 'the Workshops',
    page,
    read: WORKSHOPS,
    empty: [],
    none: 'No workshops yet.',
    answer: [DAGGER],
    shows: 'Dagger intro',
    others: READS,
  },
  {
    name: 'the people booked on a session',
    page,
    read: ROSTER,
    empty: [],
    none: 'No enrollments yet.',
    answer: [ANA],
    shows: 'Ana Roux',
    others: READS,
    open: [ROSTER_BUTTON],
  },
  {
    name: 'the instructors, in the form of a Workshop',
    page,
    read: INSTRUCTORS,
    empty: [],
    none: 'No instructors tagged yet.',
    answer: [{ personId: 'gp-1', displayName: 'Paul Petit' }],
    shows: 'Paul Petit',
    others: READS,
    open: ['+ New workshop'],
  },
  {
    name: 'the venues, in the form of a Workshop',
    page,
    read: VENUES,
    empty: [],
    none: 'No workshop-capable venues in this org yet.',
    answer: [{ ...HALL, name: 'Petite salle' }],
    shows: 'Petite salle',
    others: READS,
    open: ['+ New workshop'],
  },
  {
    name: 'the venues, on the Workshop schedule',
    page,
    read: VENUES,
    empty: [],
    none: 'No workshop-capable venues for this event yet.',
    answer: [{ ...HALL, name: 'Petite salle' }],
    shows: 'Petite salle',
    others: READS,
    open: ['Workshop schedule'],
  },
];

describeUnread(SCREENS);

describe('the Workshops, read once and refused after', () => {
  it('stay on the screen, which says that they are old', async () => {
    let down = false;
    await openScreen(
      { page, others: READS },
      {
        [WORKSHOPS]: () => (down ? FAILED_READ : [DAGGER]),
        [INSTRUCTORS]: () => (down ? [] : FAILED_READ),
      },
    );
    await press('+ New workshop');
    down = true;
    // The Retry of the instructors reads the page again.
    await press('Retry');
    expect(text()).toContain('Dagger intro');
    expect(text()).toContain('Could not load the workshops.');
    expect(buttons('Retry')).toHaveLength(1);
  });
});

describe('the breaks of the Workshop schedule, not read', () => {
  const BREAKS = `${EVENT}/workshop-breaks`;
  const LUNCH = {
    ...{ id: 'b-1', dayIndex: 0, startTime: '12:00', endTime: '13:00' },
    ...{ label: 'Lunch', color: null },
  };

  // The board drew no break and said nothing: a session was then dropped on the lunch.
  it('says so, and shows them once Retry reads them', async () => {
    let down = true;
    await openScreen(
      { page, others: READS, open: ['Workshop schedule'] },
      { [BREAKS]: () => (down ? FAILED_READ : [LUNCH]) },
    );
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load the breaks of the workshop schedule.',
    );
    down = false;
    await press('Retry');
    expect(text()).toContain('Lunch');
    expect(buttons('Retry')).toEqual([]);
  });

  it('keeps those read before, and says that they are old', async () => {
    let down = false;
    await openScreen(
      { page, others: READS, open: ['Workshop schedule'] },
      {
        [BREAKS]: () => (down ? FAILED_READ : [LUNCH]),
        [VENUES]: () => (down ? [HALL] : FAILED_READ),
      },
    );
    down = true;
    await press('Retry');
    expect(text()).toContain('Lunch');
    expect(text()).toContain('Could not load the breaks of the workshop schedule.');
  });
});

describe('the CSV of the Workshop schedule', () => {
  // "Venue removed" stood in every row, for venues nobody had removed.
  it('names the venue of a session though the venues were not read', async () => {
    let file: Blob | null = null;
    URL.createObjectURL = (blob) => ((file = blob as Blob), 'blob:csv');
    URL.revokeObjectURL = () => undefined;
    await openScreen(
      { page, others: READS, open: ['Workshop schedule'] },
      { [VENUES]: FAILED_READ },
    );
    await press('Export CSV');
    await act(async () => document.querySelector<HTMLElement>('[role="menuitem"]')!.click());
    const csv = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.readAsText(file!);
    });
    expect(csv).toContain('2027-05-22,Grande halle,,10:00,11:00,Dagger intro');
  });
});

describe('a roster that was not read', () => {
  it('offers to add nobody: who is on it is not known', async () => {
    await openScreen({ page, others: READS, open: [ROSTER_BUTTON] }, { [ROSTER]: FAILED_READ });
    expect(buttons('Add a person')).toEqual([]);
    await openScreen({ page, others: READS, open: [ROSTER_BUTTON] }, { [ROSTER]: [] });
    expect(buttons('Add a person')).toHaveLength(1);
  });
});
