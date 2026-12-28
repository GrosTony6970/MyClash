/**
 * The platform lists of `unread-lists.test.tsx`: each with the read it makes, that read's answer
 * with one row and with none, and the sentence that says there is none. The test file owns the
 * `vi.mock` calls, as with `archived-page.fixtures.tsx`.
 */
import { act, type ReactNode } from 'react';
import { createTranslator, en, getMessages } from '@myclash/i18n';
import type { OpenedPage } from '../org/[slug]/events/[eventId]/archived-page.fixtures';
import { pointsCapRow } from '../../src/components/rulesets/scoring-page.fixtures';
import ModelsPage from './ai/models/page';
import { AuditLogPanel } from './audit-log/AuditLogPanel';
import { PlatformLogPanel } from './audit-log/PlatformLogPanel';
import ClubsPage from './clubs/page';
import DataQualityPage from './data-quality/page';
import ExchangeEditRequestsPage from './exchange-edit-requests/page';
import FightersPage from './fighters/page';
import PendingClaimsPage from './global-persons/pending-claims/page';
import HemaRatingsPage from './hema-ratings/page';
import LeaguesPage from './leagues/page';
import OrganizationsPage from './organizations/page';
import ReviewQueuePage from './review-queue/page';
import { LeagueScoringSystemsTable } from './rulesets/league/_components/LeagueScoringSystemsTable';
import PenaltyRulesetsPage from './rulesets/penalty/page';
import EditScoringRulesetPage from './rulesets/scoring/[id]/edit/page';
import ScoringRulesetsPage from './rulesets/scoring/page';
import { AccountsPanel } from './users/AccountsPanel';
import WeaponsPage from './weapons/page';

export const t = createTranslator(getMessages('en'));
export const words = en.admin;
export const AT = '2026-11-20T06:05:00.000Z';

export const buttons = (label: string) =>
  [...document.querySelectorAll('button')].filter((button) => button.textContent === label);
export async function press(opened: OpenedPage, label: string) {
  await act(async () => buttons(label)[0]!.click());
  await opened.settle();
}
/** The search of the profiles page waits a moment after the last key. */
export const debounce = () => act(async () => new Promise((resolve) => setTimeout(resolve, 300)));

interface Screen {
  name: string;
  page: ReactNode;
  /** The read that fails, its answer with one row, and its answer with none. */
  read: string;
  full: unknown;
  none: unknown;
  others?: Record<string, unknown>;
  /** Words of the row. */
  row: string;
  /** The sentence of an empty list, and a figure of 0 beside it. */
  empty: string;
  zero?: string;
  /** What to press to see the list. */
  open?: (opened: OpenedPage) => Promise<void>;
}

const page = (items: unknown[]) => ({
  ...{ items, total: items.length, page: 1, perPage: 50, totalPages: 1 },
});
const LEAGUE = {
  ...{ id: 'lg1', slug: 'north', name: 'North League', season_year: 2026, status: 'draft' },
  ...{ public_visibility: false, logo_url: null, scoring_config: null },
  scoring_system: 'ffamhe_tf_2026',
};
export const CLUB = {
  ...{ id: 'c1', slug: 'lyon', name: 'Lyon Blades', abbreviation: null, city: null },
  ...{ country_code: null, logo_url: null, unverified: null, archived_at: null, created_at: AT },
};
export const CLUBS = '/api/v1/clubs?';
export const CLUB_REQUESTS = '/api/v1/clubs/review-requests?status=pending';
export const PERSONS = '/api/v1/global-persons?q=';
export const MERGES = '/api/v1/fighters/merge/audit-log';
export const TRACKED = '/api/v1/admin/hema-ratings/fighters';
export const SYNCS = '/api/v1/admin/hema-ratings/sync-history?limit=10';
export const QUEUE = '/api/v1/admin/review-queue';
export const QUEUED = {
  ...{ type: 'club_review', id: 'q1', status: 'pending', targetLabel: 'Lyon Blades' },
  ...{ targetHref: null, requesterUserId: 'u1', requesterName: 'Ana', requesterEmail: null },
  ...{ organizationId: null, organizationName: null, reason: null, rejectionReason: null },
  ...{ reviewedByUserId: null, reviewedByName: null, reviewedByEmail: null, reviewedAt: null },
  createdAt: AT,
};

export const SCREENS: Screen[] = [
  {
    name: 'the AI models',
    page: <ModelsPage />,
    read: '/api/v1/ai/models',
    full: {
      ...{ openai: [], mistral: [], google: [] },
      anthropic: [{ id: 'm1', label: 'Model One', isDefault: true, recommendedForToolUse: true }],
    },
    none: { anthropic: [], openai: [], mistral: [], google: [] },
    row: 'Model One',
    empty: words.aiSettings.catalog.empty,
  },
  {
    name: 'the organisations',
    page: <OrganizationsPage />,
    read: '/api/v1/admin/organizations?sortBy=created_at&order=desc',
    full: [
      {
        ...{ id: 'o1', name: 'Lyon HEMA', slug: 'lyon', status: 'active', owner_email: null },
        ...{ owner_name: null, owner_username: null, member_count: 1, event_count: 1 },
        ...{ created_at: AT, last_activity: null, is_protected: false },
      },
    ],
    none: [],
    row: 'Lyon HEMA',
    empty: words.organizations.empty,
  },
  {
    name: 'the weapons',
    page: <WeaponsPage />,
    read: '/api/v1/admin/weapons',
    full: [{ id: 'w1', slug: 'sabre', name: 'Sabre', active: true, usageCount: 0 }],
    none: [],
    row: 'Sabre',
    empty: words.weapons.empty,
  },
  {
    name: 'the Leagues',
    page: <LeaguesPage />,
    read: '/api/v1/admin/leagues?scope=platform',
    full: [LEAGUE],
    none: [],
    row: 'North League',
    empty: words.adminLeagues.emptyHintBefore,
  },
  {
    name: 'the Leagues, on the ranking tab',
    page: <LeaguesPage />,
    read: '/api/v1/admin/leagues?scope=platform',
    full: [LEAGUE],
    none: [],
    row: 'North League',
    empty: words.adminLeagues.noLeaguesYet,
    open: (opened) => press(opened, 'Ranking'),
  },
  {
    name: 'the clubs',
    page: <ClubsPage />,
    read: CLUBS,
    others: { [CLUB_REQUESTS]: [] },
    full: [CLUB],
    none: [],
    row: 'Lyon Blades',
    empty: words.clubs.empty,
  },
  {
    name: 'the club requests',
    page: <ClubsPage />,
    read: CLUB_REQUESTS,
    others: { [CLUBS]: [] },
    full: [
      {
        ...{ id: 'r1', organization: null, event: null },
        proposed_club: CLUB,
      },
    ],
    none: [],
    row: 'Lyon Blades',
    empty: words.clubs.requestsEmpty,
  },
  {
    name: 'the profiles',
    page: <FightersPage />,
    read: PERSONS,
    others: { [MERGES]: [] },
    full: [{ id: 'gp1', slug: 'zoe', display_name: 'Zoé Roux', given_name: 'Zoé' }],
    none: [],
    row: 'Zoé Roux',
    empty: words.globalProfiles.noProfilesFound,
    open: debounce,
  },
  {
    name: 'the merges of profiles',
    page: <FightersPage />,
    read: MERGES,
    others: { [PERSONS]: [] },
    full: [
      {
        ...{ id: 'a1', actor_user_id: null, action: 'merge', entity_id: 'gp1', created_at: AT },
        payload_json: { source: { display_name: 'Old Zoé' }, target: { display_name: 'Zoé' } },
      },
    ],
    none: [],
    row: 'Old Zoé',
    empty: words.globalProfiles.merge.noMerges,
    open: async (opened) => {
      await debounce();
      await press(opened, words.globalProfiles.tabs.merge);
    },
  },
  {
    name: 'the Fighters tracked at HEMA Ratings',
    page: <HemaRatingsPage />,
    read: TRACKED,
    full: [
      {
        ...{ globalPersonId: 'gp1', slug: null, displayName: 'Léa Martin', givenName: 'Léa' },
        ...{ familyName: 'Martin', clubName: null, photoUrl: null, hemaRatingsId: '123' },
        ...{ syncedAt: AT, ratings: [], lastCompeted: null, profileMissing: false },
      },
    ],
    none: [],
    row: 'Léa Martin',
    empty: words.hemaRatings.emptyState,
  },
  {
    name: 'the syncs with HEMA Ratings',
    page: <HemaRatingsPage />,
    read: SYNCS,
    others: { [TRACKED]: [] },
    full: [{ id: 's1', syncedAt: AT, fighterCount: 77 }],
    none: [],
    row: `77 ${words.hemaRatings.fightersLabel}`,
    empty: words.hemaRatings.syncHistoryEmpty,
    open: (opened) => press(opened, words.hemaRatings.syncHistory),
  },
  {
    name: 'the accounts',
    page: <AccountsPanel tab="platform" refreshKey={0} />,
    read: '/api/v1/admin/users?scope=platform&page=1&perPage=50',
    full: { users: [{ id: 'u1', email: 'ana@example.test' }], total: 1, page: 1, perPage: 50 },
    none: { users: [], total: 0, page: 1, perPage: 50 },
    row: 'ana@example.test',
    empty: words.users.empty,
  },
  {
    name: 'the scoring rulesets',
    page: <ScoringRulesetsPage />,
    read: '/api/v1/admin/custom-rulesets',
    full: [
      {
        ...{ id: 'rs1', code: 'own', version: '1', name: 'Own rules', description: null },
        ...{ status: 'published', is_default: false, is_system: false, updated_at: AT },
        ...{ owner_organization_id: null, public_visibility: false },
        ...{ submitted_for_review_at: null, rejected_reason: null },
      },
    ],
    none: [],
    row: 'Own rules',
    empty: words.rulesets.curatedEmpty,
  },
  {
    name: 'the penalty rulesets',
    page: <PenaltyRulesetsPage />,
    read: '/api/v1/penalty-rulesets',
    full: [
      {
        ...{ id: 'pr1', code: 'own', version: '1', name: 'Own cards', description: null },
        ...{ owner_organization_id: null, built_in: false, public_visibility: false },
        ...{ accumulation_scope: 'match', public_visibility_request_status: null },
        ...{ public_visibility_request_reason: null, archived_at: null, updated_at: AT },
      },
    ],
    none: [],
    row: 'Own cards',
    empty: words.penaltyRulesets.empty,
  },
  {
    name: 'the scoring systems of the Leagues',
    page: <LeagueScoringSystemsTable />,
    read: '/api/v1/admin/league-scoring-systems',
    full: [
      {
        ...{ id: 'ls1', code: 'own', version: '1', name: 'Own points', description: null },
        ...{ is_builtin: false, is_archived: false, is_default: false, points_by_rank: {} },
        ...{ tie_breakers: [], created_at: AT, updated_at: AT },
      },
    ],
    none: [],
    row: 'Own points',
    empty: words.rulesets.league.emptyState,
  },
  {
    name: 'the versions of a scoring ruleset',
    page: <EditScoringRulesetPage />,
    read: '/api/v1/admin/custom-rulesets/x1/versions',
    others: { '/api/v1/admin/custom-rulesets/x1': { ...pointsCapRow(null), is_system: false } },
    full: [
      {
        ...{ id: 'v1', version: '7.7.7', name: 'Own', published_at: AT },
        ...{ published_by_user_id: null, is_frozen: false },
      },
    ],
    none: [],
    row: '7.7.7',
    empty: words.rulesets.versionHistoryEmpty,
  },
  {
    name: 'the audit log',
    page: <AuditLogPanel />,
    read: '/api/v1/admin/audit-log?page=1&perPage=50',
    full: page([
      {
        ...{ id: 'a1', actor_user_id: 'u1', actorName: 'Ana', action: 'event.update' },
        ...{ entity_type: 'event', entity_id: 'ev-1', entityLabel: 'Open 2026' },
        ...{ payload_json: {}, created_at: AT, outcome: null },
      },
    ]),
    none: page([]),
    row: 'Open 2026',
    empty: words.auditLog.empty,
    zero: t('admin.auditLog.pagination.summary', { total: 0, page: 1, totalPages: 1 }),
  },
  {
    name: 'the platform log',
    page: <PlatformLogPanel />,
    read: '/api/v1/admin/platform-log?page=1&perPage=50',
    full: page([
      {
        ...{ id: 'ai:1', category: 'ai_scan', severity: 'error', occurredAt: AT, href: null },
        ...{ title: 'Scan broke', detail: null, actorUserId: null, actorName: null },
        actorEmail: null,
      },
    ]),
    none: page([]),
    row: 'Scan broke',
    empty: words.platformLog.empty,
    zero: t('admin.platformLog.pagination.summary', { total: 0, page: 1, totalPages: 1 }),
  },
  {
    name: 'the findings on the data',
    page: <DataQualityPage />,
    read: '/api/v1/admin/data-quality/findings',
    others: { '/api/v1/admin/data-quality/scans': [] },
    full: [
      {
        ...{ id: 'f1', finding_type: 'identity_gap', severity: 'low', confidence: 1 },
        ...{ status: 'open', entity_ids: {}, evidence_json: {}, created_at: AT },
        ...{ ai_summary: 'Two people, one email', recommended_action: 'Merge them' },
      },
    ],
    none: [],
    row: 'Two people, one email',
    empty: words.dataQuality.empty,
  },
  {
    name: 'the requests to change a hit',
    page: <ExchangeEditRequestsPage />,
    read: '/api/v1/admin/exchange-edit-requests?status=pending',
    full: [
      {
        ...{ id: 'x1', event_id: 'ev1', match_id: 'm1', exchange_id: 'e1', reason: 'Wrong side' },
        ...{ requested_by_user_id: 'u1', requesterName: 'Ana', requesterEmail: null },
        ...{ request_type: 'void_exchange', status: 'pending', requested_payload: {} },
        ...{ eventLabel: 'Open 2026', matchLabel: null, exchangeLabel: null, boutHref: null },
        ...{ reviewed_by_user_id: null, reviewedByName: null, reviewedByEmail: null },
        ...{ reviewed_at: null, rejection_reason: null, created_at: AT },
      },
    ],
    none: [],
    row: 'Open 2026',
    empty: words.adminDesignReq.emptyState,
    zero: t('admin.adminDesignReq.requestCount', { count: 0 }),
  },
  {
    name: 'the review queue',
    page: <ReviewQueuePage />,
    read: QUEUE,
    full: [QUEUED],
    none: [],
    row: 'Lyon Blades',
    empty: words.reviewQueue.noPending,
    zero: t('admin.reviewQueue.itemCount', { count: 0 }),
  },
  {
    name: 'the claims on a profile',
    page: <PendingClaimsPage />,
    read: '/api/v1/admin/global-person-claim-requests',
    full: [
      {
        ...{ id: 'k1', userId: 'u1', requesterEmail: 'ana@example.test', requestedAt: AT },
        globalPerson: null,
      },
    ],
    none: [],
    row: 'ana@example.test',
    empty: words.pendingClaims.empty,
  },
];
