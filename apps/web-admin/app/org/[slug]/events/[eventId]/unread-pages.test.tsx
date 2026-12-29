/** The pages of an Event, each with one read that failed: see `unread-pages.fixtures.tsx`. */
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENTS_READ } from './archived-page.fixtures';
import {
  describeUnread,
  EV,
  EVENT,
  LIST,
  LONGSWORD,
  T1,
  type Screen,
} from './unread-pages.fixtures';
import EventDetailPage from './page';
import FinalRankingPage from './finalranking/page';
import { BOUT, FORFEIT_RECORD, boutReads } from './matches/[matchId]/page.fixtures';
import MatchDetailPage from './matches/[matchId]/page';
import PersonsPage from './persons/page';
import RefereesPage from './referees/page';
import { AttachToLeaguePanel } from './tournaments/_components/AttachToLeaguePanel';
import { RecapTab } from './tournaments/[tournamentId]/settings/_components/RecapTab';
import { TournamentTab } from './tournaments/[tournamentId]/settings/_components/TournamentTab';
import TournamentsPage from './tournaments/page';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1', matchId: 'm1' }),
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

const ANA = {
  ...{ id: 'p1', givenName: 'Ana', familyName: 'Roux', email: null, clubId: null },
  ...{ clubLabel: null, claimStatus: 'unclaimed', hemaRatingsId: null, globalPersonId: null },
};
const WAITS = {
  ...{ id: 'r1', personId: 'p1', tournamentId: 't1', tournamentName: 'Longsword', seed: null },
  ...{ status: 'waitlist', entryStatus: 'waitlist', waitlistPosition: 1 },
};
const ROSTER: Record<string, unknown> = {
  [EV]: EVENT,
  ...LIST,
  [`${EV}/persons`]: [ANA],
  [`${EV}/registrations`]: [WAITS],
  [`${EV}/referees`]: [],
  [`${EV}/instructors`]: [],
  [`${EV}/presentation-texts`]: [],
};

const STATS = {
  event: {
    ...{ id: 'ev1', name: 'Open', slug: 'open', status: 'published', startDate: '2027-01-09' },
    ...{ endDate: '2027-01-10', city: null, country: null, logoUrl: null },
  },
  totals: {
    ...{ tournaments: 1, registeredFighters: 7, waitlistedFighters: 0, maxParticipants: null },
    ...{ maxWaitlist: null, uniqueFighters: 7, uniqueReferees: 3, clubsRepresented: 2 },
  },
  workshops: { workshops: 0, sessions: 0, seatsTaken: 0, seats: null, waitlisted: 0 },
  tournaments: [
    {
      ...LONGSWORD,
      ...{ entrantKind: 'individual', entrantCount: 7, waitlistedCount: 0 },
      ...{ maxParticipants: null, maxWaitlist: null, assignedRefereeCount: 3 },
    },
  ],
};
const HUB = {
  [EVENTS_READ]: [{ ...EVENT, timezone: 'Asia/Tokyo' }],
  ...LIST,
  [`${EV}/dashboard-stats`]: STATS,
  [`${EV}/readiness`]: {
    ...{ eventId: 'ev1', eventStatus: 'published', tournaments: [], checks: [], worst: 'ok' },
    counts: { ok: 0, warn: 0, critical: 0, info: 0 },
  },
  '/api/v1/organizations/org-1/ai-settings': null,
  [`${EV}/ai-usage`]: { totalSpendEur: 0, cap: null, remainingEur: null, callCount: 0 },
};

const SKILL = {
  ...{ id: 'judge', name: 'Line judge', color: 'red', isSystem: false, sortOrder: 1 },
};
const REFEREE = {
  ...{ personId: 'g1', userId: null, displayName: 'Zoe Petit', clubLabel: null },
  ...{ qualifications: [], tournamentIds: [], days: [], assignments: [], totalMatchCount: 0 },
};
const REFEREES = {
  [EV]: { ...EVENT, end_date: '2027-01-09' },
  ...LIST,
  [`${EV}/referee-skills`]: [SKILL],
  [`${EV}/referees`]: [REFEREE],
  [`${EV}/referee-qualifications`]: [],
};

const RANKING = {
  ...{ source: 'pools', livePhaseId: null, waitsForOrganiser: false, levelRuns: [] },
  entries: [
    {
      ...{ entrantId: 's1', place: 1, fighterName: 'Ana Roux', clubAbbrev: null, colour: null },
      ...{ resultKind: 'pool', eliminationRound: null, poolScore: 3 },
    },
  ],
};
const RANKED = {
  [EV]: EVENT,
  ...LIST,
  [`${T1}/bracket`]: null,
  [`${T1}/final-ranking`]: RANKING,
};

const RECAP = '/api/v1/generated-content/tournament_recap/t1?locale=en';
const BOUT_READS = boutReads({ ...BOUT, locked_at: null }, null);
const M1 = '/api/v1/matches/m1';

const SCREENS: Screen[] = [
  ...[`${EV}/persons`, `${EV}/registrations`, `${EV}/tournaments`].map((read) => ({
    name: `the participants, without ${read.split('/').pop()}`,
    ...{ page: <PersonsPage />, read, answer: ROSTER[read], others: ROSTER },
    lies: ['No participants found', 'All Participants'],
    truth: 'ROUX Ana',
  })),
  {
    name: 'the waiting list',
    empty: [],
    ...{ page: <PersonsPage />, read: `${EV}/registrations`, answer: [WAITS], others: ROSTER },
    hash: 'waiting-list',
    lies: ['No one on the waiting list', 'No tournaments in this event yet'],
    truth: 'ROUX Ana',
  },
  {
    name: 'the numbers of the Event',
    empty: { ...STATS, totals: { ...STATS.totals, tournaments: 0 }, tournaments: [] },
    ...{ page: <EventDetailPage />, read: `${EV}/dashboard-stats`, answer: STATS, others: HUB },
    lies: ['Tournaments (0)', 'No tournaments yet', 'Unique fighters'],
    truth: 'Tournaments (1)',
  },
  {
    name: 'the settings of the Event',
    others: HUB,
    ...{ page: <EventDetailPage />, read: EVENTS_READ, answer: HUB[EVENTS_READ] },
    lies: ['Europe/Paris'],
    truth: 'Asia/Tokyo',
  },
  {
    name: 'the referees',
    empty: [],
    page: <RefereesPage />,
    ...{ read: `${EV}/referees`, answer: [REFEREE], others: REFEREES },
    ...{ hash: 'referees', lies: ['No referees registered yet'], truth: 'Zoe Petit' },
  },
  {
    name: 'the referee skills',
    empty: [],
    page: <RefereesPage />,
    ...{ read: `${EV}/referee-skills`, answer: [SKILL], others: REFEREES },
    ...{ hash: 'qualifications', lies: ['No skills yet'], truth: 'Line judge' },
  },
  {
    name: 'the Tournaments',
    empty: [],
    page: <TournamentsPage />,
    ...{ read: `${EV}/tournaments`, answer: [LONGSWORD], others: { [EV]: EVENT } },
    ...{ lies: ['Create your first tournament'], truth: 'Longsword' },
  },
  {
    name: 'the settings of a Tournament',
    page: <TournamentTab tournamentId="t1" readOnly={false} readOnlyWhy={undefined} />,
    ...{ read: T1, answer: LONGSWORD, others: { [EV]: EVENT, '/api/v1/weapons?active=true': [] } },
    ...{ lies: ['Loading'], closed: ['Save'], truth: 'Weapon' },
  },
  {
    name: 'the recap of a Tournament',
    empty: null,
    page: <RecapTab tournamentId="t1" closedWhy={undefined} />,
    read: RECAP,
    answer: {
      ...{ content: 'Ana won it', status: 'published', generatedAt: '2027-01-10T10:00:00Z' },
      ...{ publishedAt: '2027-01-10T10:00:00Z', model: null },
    },
    others: { [EV]: EVENT },
    ...{ lies: ['No recap'], closed: ['Generate recap'], truth: 'Ana won it' },
  },
  {
    name: 'the League requests of an Event',
    empty: [],
    page: <AttachToLeaguePanel eventId="ev1" />,
    read: `${EV}/league-attachments`,
    answer: [
      {
        ...{ id: 'a1', league_id: 'lg2', tournament_id: 't1', status: 'approved' },
        leagues: { id: 'lg2', name: 'Paris Cup' },
        ...{ league_groups: null, tournaments: { id: 't1', name: 'Longsword' } },
      },
    ],
    others: {
      ...{ [EV]: EVENT, ...LIST, '/api/v1/leagues/lg1/groups': [] },
      '/api/v1/leagues/attachable': [{ id: 'lg1', name: 'Lyon Cup' }],
    },
    opens: ['Request league attachment'],
    ...{ lies: ['No requests yet'], closed: ['Submit request'], truth: 'Paris Cup' },
  },
  ...[`${T1}/final-ranking`, `${EV}/tournaments`].map((read) => ({
    name: `the final ranking, without ${read.split('/').pop()}`,
    ...{ page: <FinalRankingPage />, read, answer: RANKED[read as keyof typeof RANKED] },
    ...{ others: RANKED, lies: ['The final ranking appears once'], truth: 'Ana Roux' },
  })),
  {
    name: 'the bout',
    empty: { ...BOUT, red_score: 0, blue_score: 0 },
    ...{ page: <MatchDetailPage />, read: M1, answer: BOUT_READS[M1], others: BOUT_READS },
    ...{ lies: ['0–0'], truth: '5–3' },
  },
  {
    name: 'the exchanges of a bout',
    empty: [],
    page: <MatchDetailPage />,
    ...{ read: `${M1}/exchanges`, answer: BOUT_READS[`${M1}/exchanges`], others: BOUT_READS },
    ...{ lies: ['Exchanges (0)', 'No exchanges'], truth: 'Exchanges (2)' },
  },
  {
    name: 'the forfeit of a bout',
    page: <MatchDetailPage />,
    ...{ read: `${M1}/forfeit`, answer: FORFEIT_RECORD, others: BOUT_READS },
    lies: [],
    closed: ['Override result', 'Record forfeit'],
    truth: 'Void this record',
  },
];

describeUnread(SCREENS);
