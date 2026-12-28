/** The pages of a phase (Pools, Swiss, bracket), each with one read that failed: see `unread-pages.fixtures.tsx`. */
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import {
  describeUnread,
  EV,
  EVENT,
  LIST,
  LONGSWORD,
  T1,
  type Screen,
} from './unread-pages.fixtures';
import BracketPage from './bracket/page';
import { UNFOUGHT_BRACKET, bracketReads } from './bracket/page.archived.fixtures';
import PoolsPage from './pools/page';
import { poolsRead } from './pools/pools-read.fixtures';
import SwissPage from './swiss/page';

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

const RAPIER = { ...LONGSWORD, format_json: withCard(DEFAULT_FORMAT, 'swiss-single') };

const BRACKETS = {
  ...bracketReads({ t1: UNFOUGHT_BRACKET }),
  ...{ [EV]: EVENT, ...LIST, [`${T1}/bracket-entrants`]: { entrantsIn: 4 } },
};
const NO_BRACKET = ['No bracket created yet'];

const SEAT = {
  ...{ sideId: 's5', kind: 'individual', registrationId: 's5', name: 'Eve', personName: 'Eve' },
  ...{ clubLabel: null, colour: null, logoUrl: null, hemaWeightedRating: null },
};
const POOLS = {
  [EV]: EVENT,
  ...LIST,
  [`${T1}/pools`]: poolsRead('ph1', [
    { id: 'pool-a', name: 'Pool A', members: [{ ...SEAT, sideId: 's1', name: 'Ana', seed: 1 }] },
  ]),
  [`${T1}/unassigned-fighters`]: [SEAT],
  [`${T1}/conflict-check`]: { conflicts: [] },
};
const NO_POOLS = 'No pools generated yet';
const BOUTS = [{ poolId: 'pool-a', poolName: 'Pool A', round: 1, matches: [] }];
const MATCHES = {
  ...POOLS,
  [T1]: LONGSWORD,
  [`${EV}/lices`]: [],
  [`${EV}/referees`]: [],
  [`${EV}/referee-crew-conflicts`]: { uncheckedInstructors: [] },
  [`${T1}/pool-match-role-config`]: { roles: [] },
};

const SWISS = {
  ...{ phaseId: 'ph1', registeredCount: 1, ratingCoverage: null, recommendedRoundCount: 4 },
  ...{ entrants: [], rounds: [] },
  config: {
    ...{ roundCount: 4, sourcePhaseId: null, pairingMethod: 'fold', rankBy: 'swissPts' },
    ...{ grouping: { kind: 'scoreBands', boundaries: [0.5] }, tiebreakChain: [] },
    ...{ points: { win: 1, draw: 0.5, loss: 0, bye: 1 }, minRatingCoveragePercent: null },
    ...{ finalized: false },
  },
};
const STANDINGS = {
  ...{ columns: [], rankBy: 'swissPts', tiebreakChain: [], roundsCompleted: 1, roundCount: 4 },
  rows: [{ entrantId: 's1', displayName: 'Ana Roux', rank: 1, stats: { score: 1 }, status: 'in' }],
};
const SWISS_READS = {
  [EV]: EVENT,
  [`${EV}/tournaments`]: [RAPIER],
  [`${T1}/swiss-admin`]: SWISS,
  [`${T1}/swiss-standings`]: STANDINGS,
};

const BOARD = {
  ...{ roles: [], pools: [], unscheduledPools: [], candidates: [], missingSlots: [] },
  ...{ locked: false, conflicts: [], capacityWarnings: [], timeZone: 'Europe/Paris' },
};
const unit = (kind: string, name: string) => ({
  ...{ id: `u-${name}`, name, tournamentId: 't1', tournamentName: 'Longsword', liceId: null },
  ...{ scheduledStart: null, scheduledEnd: null, kind, members: [], boutCount: 1, roleSlots: [] },
  ...{ swissRound: 1, swissRoundId: 'sr1', matchIds: ['m1'] },
});
const boardOf = (kind: string, name: string) => ({ ...BOARD, pools: [unit(kind, name)] });
const BOARD_READ = `${EV}/referee-assignment-board`;
const CREW = { [`${EV}/lices`]: [], [`${EV}/referee-skills`]: [] };

const SCREENS: Screen[] = [
  {
    name: 'the bracket',
    empty: null,
    ...{ page: <BracketPage />, read: `${T1}/bracket`, answer: UNFOUGHT_BRACKET, others: BRACKETS },
    ...{ lies: NO_BRACKET, closed: ['Generate bracket'], truth: 'Re-seed Round 1' },
  },
  {
    name: 'the Tournaments of the bracket page',
    empty: [],
    ...{ page: <BracketPage />, read: `${EV}/tournaments`, answer: [LONGSWORD], others: BRACKETS },
    ...{ lies: NO_BRACKET, closed: ['Generate bracket'], truth: 'Re-seed Round 1' },
  },
  {
    name: 'the bouts to staff of a bracket',
    empty: BOARD,
    page: <BracketPage />,
    ...{
      read: BOARD_READ,
      answer: boardOf('bracket', 'LSW-B-F-M9'),
      others: { ...BRACKETS, ...CREW },
    },
    ...{ hash: 'referees', lies: ['No bracket matches'], truth: 'LSW-B-F-M9' },
  },
  {
    name: 'the Pools',
    empty: poolsRead(null),
    ...{ page: <PoolsPage />, read: `${T1}/pools`, answer: POOLS[`${T1}/pools`], others: POOLS },
    lies: [NO_POOLS],
    closed: ['Generate pools', 'Generate empty pools', 'Regenerate', '+ Add empty pool'],
    truth: 'Pool A',
  },
  {
    name: 'the Tournaments of the Pools page',
    empty: [],
    ...{ page: <PoolsPage />, read: `${EV}/tournaments`, answer: [LONGSWORD], others: POOLS },
    ...{
      lies: ['No tournament of this event has pools yet'],
      closed: ['Generate pools', 'Generate empty pools'],
      truth: 'Pool A',
    },
  },
  {
    name: 'the Fighters in no Pool',
    empty: [],
    ...{ page: <PoolsPage />, read: `${T1}/unassigned-fighters`, answer: [SEAT], others: POOLS },
    ...{ lies: ['All registered fighters are in a pool', 'Unassigned0'], truth: 'Eve' },
  },
  {
    name: 'the bouts of the Pools',
    empty: [],
    ...{ page: <PoolsPage />, read: `${T1}/pools-with-matches`, answer: BOUTS, others: MATCHES },
    ...{ hash: 'matches', lies: ['No pools yet'], truth: 'Pool A' },
  },
  {
    name: 'the Pools to staff',
    empty: BOARD,
    page: <PoolsPage />,
    ...{ read: BOARD_READ, answer: boardOf('pool', 'Pool B'), others: { ...POOLS, ...CREW } },
    ...{ hash: 'referees', lies: ['Pick a tournament to staff its pools'], truth: 'Pool B' },
  },
  {
    name: 'the Pool standings',
    page: <PoolsPage />,
    read: `${T1}/pool-standings?mode=overall`,
    answer: { columns: [], rows: [], cut: null },
    others: { ...POOLS, [`${T1}/bracket`]: null },
    ...{ hash: 'standings', lies: ['Loading'], truth: 'No matches' },
  },
  {
    name: 'the Swiss phase',
    ...{ page: <SwissPage />, read: `${T1}/swiss-admin`, answer: SWISS, others: SWISS_READS },
    ...{ lies: ['Loading'], truth: 'Ana Roux' },
  },
  {
    name: 'the Tournaments of the Swiss page',
    empty: [],
    ...{ page: <SwissPage />, read: `${EV}/tournaments`, answer: [RAPIER], others: SWISS_READS },
    ...{ lies: ['Pick a tournament'], truth: 'Ana Roux' },
  },
  {
    name: 'the bands of a Swiss phase',
    empty: { ...STANDINGS, rows: [] },
    page: <SwissPage />,
    ...{ read: `${T1}/swiss-standings`, answer: STANDINGS, others: SWISS_READS },
    ...{ lies: ['No standings yet'], truth: 'Ana Roux' },
  },
  {
    name: 'the Swiss standings',
    empty: { ...STANDINGS, rows: [] },
    page: <SwissPage />,
    ...{ read: `${T1}/swiss-standings`, answer: STANDINGS, others: SWISS_READS },
    ...{ hash: 'standings', lies: ['No standings yet'], truth: 'Ana Roux' },
  },
  {
    name: 'the Swiss rounds to staff',
    empty: BOARD,
    page: <SwissPage />,
    read: BOARD_READ,
    ...{ answer: boardOf('swiss', 'Round one'), others: { ...SWISS_READS, ...CREW } },
    ...{ hash: 'referees', lies: ['No Swiss rounds to staff'], truth: 'Round one' },
  },
];

describeUnread(SCREENS);
