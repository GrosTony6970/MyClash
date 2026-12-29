/**
 * The schedule page, the board or the programme not read (review of 2026-12-25). An empty board said
 * "no lices" and "All matches placed on the grid", under the error.
 */
import type { ReactNode } from 'react';
import { beforeEach, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { describeUnread, type UnreadScreen } from '../../../unread-screens.fixtures';
import SchedulePage from './page';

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
const PISTES = `${EVENT}/lices`;
const MATCHES = `${EVENT}/schedule`;
const BLOCKS = `${EVENT}/programme/planner/blocks`;
const PISTE = { id: 'L1', name: 'Piste Rouge', sortOrder: 0, venueId: null };
const UNPLACED = {
  ...{ id: 'm1', label: 'L1-P1-M1', status: 'scheduled', liceId: null, scheduledAt: null },
  tournamentName: 'Longsword',
};
const READS = {
  [EVENT]: {
    ...{ id: 'ev1', name: 'Open', status: 'published', timezone: 'Europe/Paris' },
    ...{ start_date: '2027-05-22', end_date: '2027-05-22' },
  },
  [PISTES]: [PISTE],
  [MATCHES]: [],
  [`${EVENT}/programme`]: [],
  [BLOCKS]: [],
  [`${EVENT}/schedule/changes`]: { undo: null, redo: null, entries: [] },
  [`${EVENT}/live-state`]: null,
  [`${EVENT}/referee-crew-conflicts`]: { conflicts: [], checkedAt: '' },
  [`${EVENT}/referee-match-assignments`]: { assignments: [], registrations: [], teamMembers: [] },
};

const page = <SchedulePage />;
const SCREENS: UnreadScreen[] = [
  {
    name: 'the pistes of the board',
    page,
    read: PISTES,
    empty: [],
    none: 'No pistes configured for this event.',
    answer: [PISTE],
    shows: 'Piste Rouge',
    others: READS,
  },
  {
    name: 'the bouts of the board',
    page,
    read: MATCHES,
    empty: [],
    none: 'All matches placed on the grid.',
    answer: [UNPLACED],
    shows: 'Unscheduled (1)',
    others: READS,
  },
  {
    name: 'the programme in the planner',
    page,
    read: BLOCKS,
    empty: [],
    none: 'No blocks for this day.',
    answer: [
      {
        ...{ id: 'b-1', dayIndex: 1, blockType: 'break', label: 'Lunch', sortOrder: 0 },
        ...{ startTime: '12:00', endTime: '13:00', tournamentId: null },
      },
    ],
    // The tab of the day that holds the bar.
    shows: 'Day 2',
    others: READS,
  },
];

describeUnread(SCREENS);
