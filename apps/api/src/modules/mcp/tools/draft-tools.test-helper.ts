import { ForbiddenException } from '@nestjs/common';
import { expect, vi } from 'vitest';
import {
  mockSupabase,
  type SupabaseRow,
  type TableSeed,
} from '../../../common/testing/supabase-chain';
import { moveKeepsRules } from '../../events/ruleset-move-config';
import {
  checkAutoAssign,
  checkPoolCrew,
  dutiesOutsideDays,
  getPoolMatchRoleConfig,
  qualifications,
  refereeLock,
  resetReferees,
} from '../../organizer-ai-assistant/referee-drafts.fixtures';
import { createRulesetRegistry } from '../../rulesets/ruleset-registry';
import type { McpCaller } from '../mcp-server';
import { confirmationKey, openConfirmation, sealConfirmation } from './write-confirmation';

// The harness of the draft tools' tests: the shared Supabase double over one Event (FAL 2026,
// club `salle-lyon`) and its Tournament (Longsword Open) with its bouts and pistes, uuid ids in
// every row, plus a decoy of each table in another Event. `createDraftFromAction` is a double:
// the tools' own work is what they ask before it and what they answer from it.

export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const EVENT = id(1);
export const ORG = id(2);
export const TOURNAMENT = id(3);
export const OTHER_EVENT = id(4);
export const DRAFT = id(5);
/** The Tournament's Pool phase, and its two bouts `LSW-P2-M04` and `LSW-P2-M05`. */
export const PHASE = id(6);
export const M04 = id(50);
export const M05 = id(51);
/** The Event's pistes `Piste 2`, `Piste 3` and `Arène`. */
export const PISTE_2 = id(40);
export const PISTE_3 = id(41);
export const ARENE = id(42);
export const caller: McpCaller = { userId: id(90), email: 'marie@example.org', clientId: id(91) };

/** The key the draft tools seal their confirmations with. */
export const key = confirmationKey('test-secret');
/** The draft's `updated_at` when it was saved, and so shown. */
export const SHOWN = '2026-12-18T09:00:00.000Z';

/** A draft's confirmation in an answer: an opaque token, and when it expires. */
export const CONFIRMED = { confirmation: expect.any(String), expiresAt: expect.any(String) };

/** What an answer's confirmation seals, opened as `apply_draft` opens it. */
export function sealedIn(answer: unknown) {
  const { confirmation } = answer as { confirmation?: unknown };
  return openConfirmation(key, confirmation, caller, Date.now(), 'draft');
}

/** The confirmation a draft tool hands Marie for the saved draft, sealed at `now`. */
export function sealDraft(to: McpCaller = caller, now = Date.now()): string {
  const payload = {
    kind: 'draft' as const,
    sub: to.userId,
    cid: to.clientId,
    draftId: DRAFT,
    eventId: EVENT,
    updatedAt: SHOWN,
  };
  return sealConfirmation(key, payload, now).token;
}

export const world = {
  readOnly: false,
  eventStatus: 'published',
  timezone: 'Europe/Paris',
  /** FAL 2026's kind, photo mode and first publish (the Event settings and status drafts, S3). */
  eventKind: 'standard',
  photoMode: 'off',
  firstPublishedAt: null as string | null,
  /** Longsword Open's `entrant_kind`; the other Event's Tournament is individual. */
  entrantKind: 'individual' as unknown,
  /** Longsword Open's format (0313): null, one pool round. */
  formatJson: null as unknown,
  /** Longsword Open's status (draft_tournament_status, S5). */
  tournamentStatus: 'published',
  /** Longsword Open's other columns (draft_tournament_settings, S5). */
  tournamentColumns: {} as SupabaseRow,
  phases: [] as SupabaseRow[],
  decoys: [] as SupabaseRow[],
  matches: [] as SupabaseRow[],
  lices: [] as SupabaseRow[],
  /** Longsword Open's Registrations and teams: what a bracket draft counts as still in. */
  registrations: [] as SupabaseRow[],
  teams: [] as SupabaseRow[],
  /** Its Pools' seats, canned: the read filters on its embed, which a seeded table does not model. */
  poolSeats: [] as SupabaseRow[],
  /** The League links (`league_tournament_links`): a live one keeps a Tournament individual. */
  leagueLinks: [] as SupabaseRow[],
  /** The scoring logins' pistes (`event_staff_lice_assignments`): what a piste delete counts. */
  staffLogins: [] as SupabaseRow[],
  /** The clubs' venues, their piste catalogues and the Events they are linked to (`link_venue`). */
  venues: [] as SupabaseRow[],
  venueLices: [] as SupabaseRow[],
  eventVenues: [] as SupabaseRow[],
  /** The Events' rosters, and what `find_club_by_name` finds for a name (the people draft, S6). */
  persons: [] as SupabaseRow[],
  clubsFound: {} as Record<string, Array<{ id: string; name: string; confidence: string }>>,
  /** More tables, or others in place of the ones here: the referees' (S8). */
  tables: {} as Record<string, TableSeed>,
};

/** `n` Registrations of Longsword Open, each of `status`. */
export const registrationsOf = (n: number, status = 'registered'): SupabaseRow[] =>
  Array.from({ length: n }, (_, i) => ({ id: id(100 + i), tournament_id: TOURNAMENT, status }));

const eventRow = (over: SupabaseRow): SupabaseRow => ({
  name: 'FAL 2026',
  start_date: '2026-03-14',
  end_date: '2026-03-15',
  timezone: 'Europe/Paris',
  city: 'Lyon',
  country: 'FR',
  event_kind: world.eventKind,
  photo_mode: world.photoMode,
  first_published_at: world.firstPublishedAt,
  ...over,
});

const tournamentRow = (over: SupabaseRow): SupabaseRow => ({
  name: 'Longsword Open',
  status: 'published',
  entrant_kind: 'individual',
  events: { id: EVENT, status: 'published', organization_id: ORG, event_kind: 'standard' },
  ...over,
});

/** Ours, and another Event's Tournament `sabre-open`, each with its phases. */
const TOURNAMENTS: SupabaseRow[] = [
  tournamentRow({
    id: id(21),
    event_id: OTHER_EVENT,
    slug: 'sabre-open',
    name: 'Sabre Open',
    phases: [{ id: id(20) }],
  }),
  tournamentRow({
    id: TOURNAMENT,
    event_id: EVENT,
    slug: 'longsword-open',
    phases: [{ id: PHASE }],
  }),
];

/**
 * The Pools' decoys: another Tournament's Pools, and this one's bracket. The bracket tests
 * set their own in `world.decoys`.
 */
export const DECOY_PHASES: SupabaseRow[] = [
  { id: id(20), tournament_id: id(21), type: 'pool' },
  { id: id(22), tournament_id: TOURNAMENT, type: 'single_elim' },
];

/** A bout as the matches select reads it: Pool 2 of a longsword Tournament. */
export function bout(over: SupabaseRow): SupabaseRow {
  return {
    phase_id: PHASE,
    scheduled_at: null,
    pool_id: id(7),
    lice_id: null,
    lices: null,
    phases: { config_json: {}, tournaments: { weapon: 'longsword' } },
    pools: { sort_order: 1 },
    bracket_slots: null,
    swiss_rounds: null,
    ...over,
  };
}

/** The bouts: ours, and another Tournament's with the same code. */
const BOUTS: SupabaseRow[] = [
  bout({ id: M04, match_number_label: 'M04' }),
  bout({ id: M05, match_number_label: 'M05' }),
  bout({ id: id(52), phase_id: id(20), match_number_label: 'M04' }),
];

/** The pistes: the Event's, and another Event's with one of the same names. */
const LICES: SupabaseRow[] = [
  { id: PISTE_2, event_id: EVENT, name: 'Piste 2' },
  { id: PISTE_3, event_id: EVENT, name: 'Piste 3' },
  { id: ARENE, event_id: EVENT, name: 'Arène' },
  { id: id(43), event_id: OTHER_EVENT, name: 'Piste 2' },
];

export const assertOrgRole = vi.fn();
export const createDraftFromAction = vi.fn();
/** The draft engine's Apply, Reject and read, as `apply_draft` and `reject_draft` call them. */
export const engineApply = vi.fn();
export const engineReject = vi.fn();
export const getDraft = vi.fn();
export const usableRulesetVersion = vi.fn();
/** The settings save, asked with `checkOnly` by the settings draft (S5). */
export const updateTournament = vi.fn();
export const getClient = vi.fn();
export const placeMatches = vi.fn();
/** "Unassign from"'s owner, asked with `checkOnly` by the removal draft (S6). */
export const forceDeleteRegistration = vi.fn();
/** The pool rounds' owner, asked what it would do by the pool round drafts (S7). Never its writes. */
export const checkPrepareRound = vi.fn();
export const checkDrawRound = vi.fn();

/** The draft `createDraftFromAction` answers: every field of the API's draft, ids included. */
export function savedDraft(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: DRAFT,
    eventId: EVENT,
    tournamentId: TOURNAMENT,
    draftType: 'pool_plan',
    prompt: 'Claude proposed: generate_pools',
    summary: null,
    proposedActions: [{ kind: 'generate_pools', tournamentId: TOURNAMENT, poolCount: 4 }],
    validationState: { ok: true, warnings: [], errors: [] },
    status: 'ready',
    applyStarted: false,
    error: null,
    updatedAt: SHOWN,
    readable: [{ kind: 'generate_pools', tournament: { name: 'Longsword Open' }, poolCount: 4 }],
    ...over,
  };
}

export function resetWorld(): void {
  Object.assign(world, {
    readOnly: false,
    eventStatus: 'published',
    timezone: 'Europe/Paris',
    eventKind: 'standard',
    photoMode: 'off',
    firstPublishedAt: null,
    entrantKind: 'individual',
    formatJson: null,
    tournamentStatus: 'published',
    tournamentColumns: {},
    phases: [],
    decoys: DECOY_PHASES,
    matches: [...BOUTS],
    lices: [...LICES],
    registrations: [],
    teams: [],
    poolSeats: [],
    leagueLinks: [],
    staffLogins: [],
    venues: [],
    venueLices: [],
    eventVenues: [],
    persons: [],
    clubsFound: {},
    tables: {},
  });
  resetReferees();
  assertOrgRole.mockReset().mockResolvedValue('admin');
  createDraftFromAction.mockReset().mockResolvedValue(savedDraft());
  engineApply.mockReset().mockResolvedValue({ status: 'applied' });
  engineReject.mockReset().mockResolvedValue(savedDraft({ status: 'rejected' }));
  getDraft.mockReset().mockResolvedValue(savedDraft());
  usableRulesetVersion.mockReset().mockResolvedValue('1.1.0');
  updateTournament.mockReset().mockResolvedValue(null);
  placeMatches.mockReset().mockResolvedValue(undefined);
  forceDeleteRegistration.mockReset().mockResolvedValue([]);
  checkPrepareRound.mockReset();
  checkDrawRound.mockReset();
  getClient.mockReset().mockResolvedValue({ data: { client_name: 'Claude' }, error: null });
}

export const forbidden = () => new ForbiddenException('Requires admin role or higher');

/** The Tournaments, the one under test carrying `world`'s entrant kind and format. */
const tournamentRows = () =>
  TOURNAMENTS.map((t) =>
    t['id'] === TOURNAMENT
      ? {
          ...t,
          entrant_kind: world.entrantKind,
          format_json: world.formatJson,
          status: world.tournamentStatus,
          ...world.tournamentColumns,
        }
      : t,
  );

/** Another club's Event, and FAL 2026 as `world` has it. */
const eventRows = () => [
  eventRow({
    id: OTHER_EVENT,
    slug: 'other-2026',
    status: 'published',
    organization_id: id(9),
    organizations: { slug: 'other-club' },
  }),
  eventRow({
    id: EVENT,
    slug: 'fal-2026',
    status: world.eventStatus,
    timezone: world.timezone,
    organization_id: ORG,
    organizations: { slug: 'salle-lyon' },
  }),
];

const REGISTRY = createRulesetRegistry();

/** The Events' service as a draft tool asks it. */
const eventsDouble = {
  usableRulesetVersion,
  updateTournament,
  // The save's own rule over the real built-ins (every TF_v1 version, not only the latest).
  moveKeepsRules: (fromCode: string, toCode: string, toVersion: string) =>
    moveKeepsRules(REGISTRY, { fromCode, toCode, toVersion }),
};

/** The double over `world`, and the deps a draft tool takes. */
export function harness(confirmKey: Buffer | null = key) {
  const supabase = mockSupabase({
    feature_flags: { rows: [{ key: 'read_only_mode', enabled: world.readOnly }] },
    events: { rows: eventRows() },
    tournaments: { rows: tournamentRows() },
    phases: { rows: [...world.decoys, ...world.phases] },
    matches: { rows: world.matches },
    lices: { rows: world.lices },
    registrations: { rows: world.registrations },
    teams: { rows: world.teams },
    pool_members: { data: world.poolSeats, error: null },
    league_tournament_links: { rows: world.leagueLinks },
    event_staff_lice_assignments: { rows: world.staffLogins },
    venues: { rows: world.venues },
    venue_lices: { rows: world.venueLices },
    event_venues: { rows: world.eventVenues },
    persons: { rows: world.persons },
    organizations: { rows: [{ id: ORG, name: 'Salle Lyon' }] },
    weapon_catalog: {
      rows: [
        { name: 'Longsword', active: true },
        { name: 'Sabre', active: false },
      ],
    },
    ...world.tables,
  });
  // Called with a `.limit()` after it, which the shared rpc double does not chain.
  supabase.rpc.mockImplementation(((_name: string, args: { search_name: string }) => ({
    limit: async () => ({ data: world.clubsFound[args.search_name] ?? [], error: null }),
  })) as never);
  const deps = {
    supabase: { service: { ...supabase.service, auth: { admin: { oauth: { getClient } } } } },
    orgs: { assertOrgRole },
    assistant: {
      createDraftFromAction,
      applyDraft: engineApply,
      updateDraft: engineReject,
      getDraft,
    },
    placement: { placeMatches },
    assignments: { forceDeleteRegistration },
    boutWrites: { checkPrepareRound, checkDrawRound },
    qualifications,
    refereeLock,
    refereeBoard: { dutiesOutsideDays, checkPoolCrew, getPoolMatchRoleConfig, checkAutoAssign },
    events: eventsDouble,
    confirmKey,
  } as never;
  return { supabase, deps };
}
