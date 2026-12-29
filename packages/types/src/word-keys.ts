import type { ClaimStatus } from './persons';
import type { ClockStatus } from './match-clock';
import type { MatchStatus } from './match-status';
import type { TournamentSideColor } from './scoring-config';
import type { StaffRole } from './staff-role';

/**
 * The i18n KEY of every status word and of every standings column word, as pure data. Types and
 * data only, on a subpath: it ships to no page through the package root. The web apps word a state
 * through `@myclash/ui` (which re-exports this); the API words it with the same keys (ruling 1141).
 */

/** `tournaments.status`. */
export type TournamentStatus = 'draft' | 'published' | 'running' | 'completed' | 'archived';

/**
 * The colours a Tournament, a team or a Workshop is given, in the order a picker shows them: the one list,
 * for the web's pickers and for Claude's drafts of teams.
 */
export const TOURNAMENT_COLORS = [
  'red',
  'blue',
  'green',
  'amber',
  'violet',
  'teal',
  'orange',
  'purple',
  'yellow',
  'gold',
  'silver',
  'bronze',
  'slate',
  'black',
  'white',
] as const;

/** The colours a screen can name (the accent palette of `@myclash/ui`): each of them can be given. */
export type ColorToken = (typeof TOURNAMENT_COLORS)[number];

/** `events.status`: the five values of `events_status_check` (pinned by the ui test). */
export type EventStatus = 'draft' | 'published' | 'running' | 'completed' | 'archived';

/** `registrations.status`: the five values of `registration_status_check` (pinned by the ui test). */
export type RegistrationStatus =
  'registered' | 'checked_in' | 'withdrawn' | 'disqualified' | 'waitlist';

/**
 * `organization_members.role`. No CHECK: pinned by the ui test to the ladder of `has_org_role`,
 * the one SQL that names every role.
 */
export type OrgMemberRole =
  'owner' | 'admin' | 'editor' | 'scorekeeper' | 'referee' | 'workshop_lead' | 'read_only';

/** `workshop_sessions.status`: the four values of `workshop_session_status_check` (pinned by the
 *  ui test). A cancelled one is shown struck through on every page (ruling 526). */
export type WorkshopSessionStatus = 'scheduled' | 'running' | 'completed' | 'cancelled';

/**
 * The one word for each state of each domain, in every app (quick win X1, operator ruling
 * 2026-10-14). A screen asks for the KEY and words it with its own `t`: this module never
 * translates by itself, and must not import a message tree.
 *
 * Each map is a `Record` over the domain's union, so a state added to the union does not compile
 * until it has a word; and every key is written whole, so the i18n sweep checks each word both
 * ways (a key with no word, a word nobody asks for).
 */
const MATCH: Record<MatchStatus, string> = {
  scheduled: 'common.status.match.scheduled',
  running: 'common.status.match.running',
  paused: 'common.status.match.paused',
  completed: 'common.status.match.completed',
  voided: 'common.status.match.voided',
};

const CLOCK: Record<ClockStatus, string> = {
  idle: 'common.status.clock.idle',
  running: 'common.status.clock.running',
  halted: 'common.status.clock.halted',
  ended: 'common.status.clock.ended',
};

const EVENT: Record<EventStatus, string> = {
  draft: 'common.status.event.draft',
  published: 'common.status.event.published',
  running: 'common.status.event.running',
  completed: 'common.status.event.completed',
  archived: 'common.status.event.archived',
};

const TOURNAMENT: Record<TournamentStatus, string> = {
  draft: 'common.status.tournament.draft',
  published: 'common.status.tournament.published',
  running: 'common.status.tournament.running',
  completed: 'common.status.tournament.completed',
  archived: 'common.status.tournament.archived',
};

const REGISTRATION: Record<RegistrationStatus, string> = {
  registered: 'common.status.registration.registered',
  checked_in: 'common.status.registration.checked_in',
  withdrawn: 'common.status.registration.withdrawn',
  disqualified: 'common.status.registration.disqualified',
  waitlist: 'common.status.registration.waitlist',
};

const CLAIM: Record<ClaimStatus, string> = {
  unclaimed: 'common.status.claim.unclaimed',
  guest_active: 'common.status.claim.guest_active',
  claimed: 'common.status.claim.claimed',
};

// Roles say the words of docs/HIERARCHY.md: `workshop_lead` is an Instructor.
const ORG_ROLE: Record<OrgMemberRole, string> = {
  owner: 'common.status.orgRole.owner',
  admin: 'common.status.orgRole.admin',
  editor: 'common.status.orgRole.editor',
  scorekeeper: 'common.status.orgRole.scorekeeper',
  referee: 'common.status.orgRole.referee',
  workshop_lead: 'common.status.orgRole.workshop_lead',
  read_only: 'common.status.orgRole.read_only',
};

const STAFF_ROLE: Record<StaffRole, string> = {
  scoring: 'common.status.staffRole.scoring',
  checkin: 'common.status.staffRole.checkin',
  gear: 'common.status.staffRole.gear',
  photos: 'common.status.staffRole.photos',
};

// The words a screen showed raw before X1 (operator ruling 2026-10-15), each over its own
// list of values: a Swiss round, a Pool's standings, an AI draft, a data scan, a League's
// roles and attachments, a person's part at an Event, a referee's assignment, a colour.
type SwissRoundStatus = 'pending' | 'running' | 'completed';
type PoolState = 'in_progress' | 'completed';
type AiDraftStatus = 'draft' | 'ready' | 'failed' | 'applied' | 'rejected';
type ScanStatus = 'running' | 'completed' | 'failed' | 'budget_reached';
type LeagueUserRole = 'owner' | 'admin';
type LeagueOrgRole = 'owner' | 'admin' | 'member';
type LeagueAttachmentStatus = 'requested' | 'approved' | 'rejected' | 'removed';
type RefereeAssignmentStatus = 'assigned' | 'pending' | 'confirmed';

const SWISS_ROUND: Record<SwissRoundStatus, string> = {
  pending: 'common.status.swissRound.pending',
  running: 'common.status.swissRound.running',
  completed: 'common.status.swissRound.completed',
};

const POOL_STATE: Record<PoolState, string> = {
  in_progress: 'common.status.poolState.in_progress',
  completed: 'common.status.poolState.completed',
};

const AI_DRAFT: Record<AiDraftStatus, string> = {
  draft: 'common.status.aiDraft.draft',
  ready: 'common.status.aiDraft.ready',
  failed: 'common.status.aiDraft.failed',
  applied: 'common.status.aiDraft.applied',
  rejected: 'common.status.aiDraft.rejected',
};

const SCAN: Record<ScanStatus, string> = {
  running: 'common.status.scan.running',
  completed: 'common.status.scan.completed',
  failed: 'common.status.scan.failed',
  budget_reached: 'common.status.scan.budgetReached',
};

const LEAGUE_USER_ROLE: Record<LeagueUserRole, string> = {
  owner: 'common.status.leagueUserRole.owner',
  admin: 'common.status.leagueUserRole.admin',
};

const LEAGUE_ORG_ROLE: Record<LeagueOrgRole, string> = {
  owner: 'common.status.leagueOrgRole.owner',
  admin: 'common.status.leagueOrgRole.admin',
  member: 'common.status.leagueOrgRole.member',
};

const LEAGUE_ATTACHMENT: Record<LeagueAttachmentStatus, string> = {
  requested: 'common.status.leagueAttachment.requested',
  approved: 'common.status.leagueAttachment.approved',
  rejected: 'common.status.leagueAttachment.rejected',
  removed: 'common.status.leagueAttachment.removed',
};

const REFEREE_ASSIGNMENT: Record<RefereeAssignmentStatus, string> = {
  assigned: 'common.status.refereeAssignment.assigned',
  pending: 'common.status.refereeAssignment.pending',
  confirmed: 'common.status.refereeAssignment.confirmed',
};

const WORKSHOP_SESSION: Record<WorkshopSessionStatus, string> = {
  scheduled: 'common.status.workshopSession.scheduled',
  running: 'common.status.workshopSession.running',
  completed: 'common.status.workshopSession.completed',
  cancelled: 'common.status.workshopSession.cancelled',
};

// A colour's name: every ColorToken and every side colour a Tournament may pick.
const COLOR: Record<ColorToken | TournamentSideColor, string> = {
  red: 'common.status.color.red',
  blue: 'common.status.color.blue',
  green: 'common.status.color.green',
  yellow: 'common.status.color.yellow',
  purple: 'common.status.color.purple',
  orange: 'common.status.color.orange',
  black: 'common.status.color.black',
  white: 'common.status.color.white',
  amber: 'common.status.color.amber',
  violet: 'common.status.color.violet',
  teal: 'common.status.color.teal',
  gold: 'common.status.color.gold',
  silver: 'common.status.color.silver',
  bronze: 'common.status.color.bronze',
  slate: 'common.status.color.slate',
  grey: 'common.status.color.grey',
  brown: 'common.status.color.brown',
  pink: 'common.status.color.pink',
};

export const STATUS_LABEL_KEYS = {
  match: MATCH,
  clock: CLOCK,
  event: EVENT,
  tournament: TOURNAMENT,
  registration: REGISTRATION,
  claim: CLAIM,
  orgRole: ORG_ROLE,
  staffRole: STAFF_ROLE,
  swissRound: SWISS_ROUND,
  poolState: POOL_STATE,
  aiDraft: AI_DRAFT,
  scan: SCAN,
  leagueUserRole: LEAGUE_USER_ROLE,
  leagueOrgRole: LEAGUE_ORG_ROLE,
  leagueAttachment: LEAGUE_ATTACHMENT,
  refereeAssignment: REFEREE_ASSIGNMENT,
  workshopSession: WORKSHOP_SESSION,
  color: COLOR,
} as const;

export type StatusLabelDomain = keyof typeof STATUS_LABEL_KEYS;
export type StatusOf<Domain extends StatusLabelDomain> = keyof (typeof STATUS_LABEL_KEYS)[Domain];

/** The i18n key of one state's word. */
export function statusLabelKey<Domain extends StatusLabelDomain>(
  domain: Domain,
  status: StatusOf<Domain>,
): string {
  return (STATUS_LABEL_KEYS[domain] as Record<PropertyKey, string>)[status]!;
}

/** True when the domain has a word for this value, read as a plain string. */
export function isKnownStatus<Domain extends StatusLabelDomain>(
  domain: Domain,
  status: string,
): status is StatusOf<Domain> & string {
  return Object.hasOwn(STATUS_LABEL_KEYS[domain], status);
}

/**
 * The word for each standings column a ruleset or the Swiss service can send (quick win O20,
 * operator ruling 2026-10-14): one key per stat, so a French organiser reads "Victoires", not
 * the ruleset's English "Wins". Every key is written whole so the i18n sweep checks each one.
 */
const STAT_WORD: Readonly<Record<string, string>> = {
  score: 'common.standings.score',
  W: 'common.standings.W',
  L: 'common.standings.L',
  D: 'common.standings.D',
  F: 'common.standings.F',
  ptsScored: 'common.standings.ptsScored',
  ptsConceded: 'common.standings.ptsConceded',
  diff: 'common.standings.diff',
  doubles: 'common.standings.doubles',
  hitsGiven: 'common.standings.hitsGiven',
  hitsReceived: 'common.standings.hitsReceived',
  hitsFor: 'common.standings.hitsFor',
  hitsAgainst: 'common.standings.hitsAgainst',
  hitDiff: 'common.standings.hitDiff',
  winsPerBout: 'common.standings.winsPerBout',
  swissPts: 'common.standings.swissPts',
  buchholz: 'common.standings.buchholz',
  buchholzCut1: 'common.standings.buchholzCut1',
  sonnebornBerger: 'common.standings.sonnebornBerger',
  opponentWinPct: 'common.standings.opponentWinPct',
  headToHead: 'common.standings.headToHead',
};

/** Every column key this owner has a word for (the ui test pins the rulesets' keys to it). */
export const STANDINGS_COLUMN_KEYS: readonly string[] = Object.keys(STAT_WORD);

/** The i18n key of a standings column's word, or undefined for a column no list knows. */
export function standingsColumnWordKey(column: string): string | undefined {
  return Object.hasOwn(STAT_WORD, column) ? STAT_WORD[column] : undefined;
}
