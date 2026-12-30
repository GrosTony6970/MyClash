import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DEFAULT_EVENT_TIMEZONE } from '@myclash/time';
import { deleteInstructorPhotosOf } from '../workshops/workshop-instructor-photo';
import { storeEventImage } from './event-assets';
import {
  allowsDirectHardDelete,
  asEventKind,
  countsTowardStats,
  DEFAULT_EVENT_KIND,
} from '@myclash/types';
import { RULES_CHANGE_CODES, type RulesChange } from '@myclash/types/rules-change';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog } from '../../common/audit-log';
import { assertCanReadEventRow, tournamentNotFound } from '../../common/auth/event-read-gate';
import {
  hiddenFromReader,
  PUBLIC_TOURNAMENT_STATUSES,
  readableEvent,
  visibleTournaments,
  type CompetitionEvent,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { hasPlatformTier } from '../../common/auth/platform-role';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { eventHemaRatingsId, type RatedPerson } from '../hema-ratings/event-hema-ratings-id';
import { normalizePersonName, type WeaponRating } from '../hema-ratings/weapon-rating';
import { applyReachable } from '../fighters/directory-predicate';
import { resolveCatalogWeapon } from '../fighters/weapon-catalog.util';
import { OrganizationsService, roleAtLeast } from '../organizations/organizations.service';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { LeaguesService, isPublicLeague } from '../leagues/leagues.service';
import { ClubsService } from '../clubs/clubs.service';
import { buildRoundCode } from '../matches/round-code.helper';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { plannedEndIso, plannedLengthOf } from '../schedule/planned-length';
import { derivePoolSchedule, type PoolMatchTimeRow } from './pool-schedule';
import {
  fetchRefereeSkillIndex,
  inRoleOrder,
  type RefereeSkill,
} from '../matches/referee-assignment-index';
import { publishedPoolCrews } from './published-pool-crews';
import { addTeamSeats, readTeamSeats, type ParticipantRow } from './participant-team-seats';
import { sideColorsFromScoringConfig } from './side-colors';
// A zod schema, not a provider — a plain file import, so no module edge to the
// Swiss modules and nothing for module-graph.test.ts to object to.
import { parseSwissConfig } from '../swiss/dto/swiss-config.dto';
import { END_BEFORE_START } from './date-window';
import { eventSlugTaken, eventSlugTakenRefusal, eventWriteRefusal } from './event-slug-free';
import { statusSwitch, writeStatusSwitch, type StatusSwitch } from './event-status-switch';
import { computeEventReadiness, type ReadinessRows } from './event-readiness';
import { buildReadinessSnapshot } from './event-readiness-snapshot';
import {
  readPendingReviews,
  readPooledRegistrations,
  readPoolPlaces,
  readScoredLices,
} from './event-readiness-reads';
import { isLive } from '../../common/live-status';
import { sanitizePostgrestFilterValue } from '../../common/postgrest-filter';
import type {
  CreateEventDto,
  CreateTournamentDto,
  EventClubQueryDto,
  EventQueryDto,
  SubmitEventClubRequestDto,
  UpdateEventDto,
  UpdateTournamentDto,
} from './dto/events.dto';
import type { RepinTournamentRulesetDto } from './dto/repin-ruleset.dto';
import {
  publicPoolBoutSides,
  publicPoolMember,
  type PublicPoolBoutRow,
  type PublicPoolMemberRow,
} from './public-pool-sides';
import { TEAM_SIDE_EMBEDS } from '../matches/bout-side-labels';
import {
  bracketEntrantIdsOf,
  bracketSlotSides,
  SLOT_TEAM_EMBEDS,
  type EmbeddedSlotSides,
  type WinnerOfBout,
} from '../matches/bracket-slot-sides';
import type { RegistrationEmbed } from '../matches/side-label';
import type { BracketSlotWire } from '@myclash/types/bracket-side';
import { PoolStandingsService } from '../pool-standings/pool-standings.service';
import { SelectableRulesetsService } from '../rulesets/selectable-rulesets.service';
import { RulesetHashService, type TournamentHashRow } from '../ruleset-hash/ruleset-hash.service';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import {
  buttonValuesOf,
  clockLocks,
  diffRulesetBuckets,
  projectRulesetBuckets,
  RulesetRegistry,
  stableStringify,
} from '@myclash/rulesets';
import type { BucketDiff, RulesClock, RulesetBucketInputs } from '@myclash/rulesets';
import {
  normalizeTournamentLockConfig,
  normalizeTournamentScoringConfig,
} from './tournament-config';
import { deepMergeJson } from '../../common/deep-merge';
import {
  moveKeepsRules,
  nextOfMove,
  offeredSettingsOfSave,
  rulesSeedOf,
  settingsOfSeed,
  type RulesSeed,
} from './ruleset-move-config';
import { assertRulesetOffers } from './ruleset-offers';
import { cardChangeLocked, tournamentClockOf } from './tournament-clock';
import {
  hasRecordedResults,
  PLANNING_STATUSES,
  tournamentDeleteForbidden,
  tournamentDeleteRefusal,
} from './tournament-delete-rules';
import { forkSettingsOf } from './swap-rule';
import { assertKindSwitchPlayable } from './duels-rule';
import { insertFromAnother, listTournamentSources } from './start-from';
import {
  assertAuditedSaveShape,
  changesRulesColumn,
  lockOfSettingsSave,
  failClosed,
  needsAudit,
  type SaveLock,
} from './settings-save-lock';
import { forfeitChangesOfSave } from './forfeit-changes-save';
import { followNamed, previewFighters, type RulesFollow } from './rules-change-fighters';
import type { ForfeitSide } from './forfeit-rules-lock';
import { tournamentCardRules } from '../penalties/card-rules-pin';
// Value imports ON PURPOSE: `import type` erases the DI metadata of a constructor parameter.
import { FighterStatusService } from '../matches/fighter-status.service';
import { mayReadContactFields } from '../../common/auth/contact-fields';
import { EntityLabelService } from '../entity-label/entity-label.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { applyForfeitPatch, type ForfeitChanges } from '@myclash/types/forfeit-rules';
import { scoringKindOf, scoringStructureOf } from '../ruleset-hash/scoring-structure';
import { loadRulesetRepins } from './rules-change-notice';
import { readWorkshopTotals } from './workshop-totals';
import { entrantCountsOf, readRegistrationsOf, readTeamsOf } from './entrant-counts';
import {
  assertFitsKind,
  countTournamentEntrants,
  kindColumnsOfSave,
  kindInForce,
  storedKind,
  type EntrantKind,
} from './tournament-kind';
import { seatWeaponsColumnOf } from './seat-weapons';
import { endPresentationsOfOverEvent, endPresentationsOnChange } from './presentation-setting';
import { armouryColumnOf, armouryWriteRefusal, assertOneWeaponSource } from './armoury-stock';
import { assertTeamRulesFit } from '../teams/composition/rules-fit';
import { compositionCountsOf } from '../teams/composition/composition-counts';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';
import { formatColumnOfSave, tournamentCompleted } from './tournament-format';
import { phasesOfRead } from './tournament-phases';
import {
  formatOrDamaged,
  withFormatUses,
  type EventPhaseUses,
  type PoolTier,
} from '@myclash/types/tournament-format';
import { isDrawn, poolPhasesOf } from '../phases/pool-phases';
import {
  appliedRow,
  assertConfirmedName,
  assertReadAsExpected,
  assertRulesOpen,
  pairOf,
  scoringChangesOf,
  writeAuditedRules,
  type NextRules,
} from './audited-rules-write';
import {
  buildCodedForkRow,
  buildSeededScoringConfig,
  freezeRulesetVersion,
  isSystemRuleset,
  normalizeRulesetVersion,
  refuseNonTfBase,
  resolveRulesetConfigDefaults,
  resolveRulesetGrammar,
  resolveRulesetLabel,
} from './ruleset-defaults';
import {
  freezePenaltyRulesetVersion,
  loadPinnablePenaltyRulesetVersion,
} from '../penalties/penalty-version.util';
import {
  databaseFailed,
  isUniqueViolation,
  reportDatabaseFault,
} from '../../common/database-failed';
import { PHASE_VENUE_COLUMNS, phaseVenuesOf, type PhaseVenueRow } from '../venues/phase-venues';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { databaseReason } from '../../common/log-reason';
import type { ListBoard } from '@myclash/types/screen-board';
import { boutsOfSlots } from '../matches/bouts-of-slots';
import {
  LIST_BOARD_ROUNDS,
  LIST_BOARD_RULES,
  listBoardOf,
  NO_BOUT_BOARD,
} from '../matches/list-board';

/**
 * Distinct people with an ACTIVE registration across the event, deduped by
 * identity (`persons.global_person_id`, falling back to `person_id`). A fighter
 * entered in two tournaments counts once. "Active" mirrors the registered-total
 * filter: waitlisted/withdrawn/disqualified rows are excluded.
 */
export function countUniqueActiveFighters(
  registrations: Array<{ person_id: string; status: string | null }>,
  globalByPersonId: Map<string, string | null>,
): number {
  const keys = new Set<string>();
  for (const r of registrations) {
    if (['withdrawn', 'disqualified', 'waitlist'].includes(r.status ?? '')) continue;
    keys.add(globalByPersonId.get(r.person_id) ?? r.person_id);
  }
  return keys.size;
}

/** Distinct `person_id` count (person_id already references global_persons). */
export function countDistinctPersonIds(rows: Array<{ person_id: string }>): number {
  return new Set(rows.map((r) => r.person_id)).size;
}

/**
 * The Swiss summary of a Tournament with no Swiss phase. A Tournament that is not public yet
 * answers it too: its phases are not read.
 */
function noSwissPhase() {
  return {
    swissPhaseId: null,
    swissRoundCount: 0,
    swissRoundsCompleted: 0,
    swissFinalized: false,
  };
}

export interface EventLogoUpload {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

/** A move of a Tournament's ruleset pair: from the stored pair to the target. */
interface RulesetPairMove {
  fromCode: string;
  fromVersion: string;
  toCode: string;
  toVersion: string;
}

/** The columns an Event write sets; leaving draft stamps `first_published_at` with `updated_at`. */
type EventWrite = Record<string, unknown> & { updated_at: string };

/**
 * A referee of a Pool or of a bracket bout, as the public Tournament page shows them.
 * `role` is a `referee_skills.id`, never a word for a reader; `roleLabel` is that skill's
 * name, or null when the skill is gone (the page then says "Referee").
 */
export interface PublicRefereeChip {
  role: string | null;
  roleLabel: string | null;
  displayName: string;
  status: string;
  skillColor: string;
}

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly registry: RulesetRegistry,
    private readonly leagues?: LeaguesService,
    private readonly clubs?: ClubsService,
    // Optional so existing direct-construction unit tests keep working; the
    // app provides it via HemaRatingsModule (imported by EventsModule).
    @Optional() private readonly hemaRatings?: HemaRatingsService,
    // Optional for the same reason; the app provides it via PoolStandingsModule.
    // Used by the audited ruleset re-pin to snapshot before/after placings.
    @Optional() private readonly poolStandings?: PoolStandingsService,
    // Optional for the same reason; provided via RulesetsModule. The four doors
    // that set a Tournament's pair from a request REJECT with it one it does not
    // offer, or that won't resolve for scoring (`usableRulesetVersion`).
    @Optional() private readonly selectableRulesets?: SelectableRulesetsService,
    // Optional for the same reason; provided via RulesetHashModule. Computes the
    // tournament's effective content-hash identity, stamped at create/update/re-pin.
    @Optional() private readonly rulesetHash?: RulesetHashService,
    // Optional for the same reason; provided via MatchesModule. The Fighters follow an audited
    // forfeit rules change; that door refuses to write without it (`fighterStatusService`).
    @Optional() private readonly fighterStatus?: FighterStatusService,
    // Optional for the same reason; global (EntityLabelModule). Names the Fighters it moves.
    @Optional() private readonly entityLabels?: EntityLabelService,
    // Optional for the same reason; provided via TournamentCompletionModule. An Event saved as
    // completed completes its open Tournaments (ruling 892).
    @Optional() private readonly tournamentCompletion?: TournamentCompletionService,
  ) {}

  /**
   * Recompute + persist a tournament's effective content-hash identity. Called
   * after any change to its ruleset/config/penalty pin. Best-effort and optional
   * (unit tests construct EventsService without the hash service).
   */
  private async stampTournamentContentHash(tournamentId: string): Promise<void> {
    await this.rulesetHash?.stampTournamentContentHash(tournamentId);
  }

  /**
   * The version to pin for a penalty ruleset on a Tournament of `event`, which
   * refuses another organisation's private ruleset (operator rulings 64, 66).
   * `loadPinnablePenaltyRulesetVersion` owns the rule; this names the Event's
   * organisation for Tournament create and edit.
   */
  private pinnablePenaltyVersion(event: unknown, rulesetId: string): Promise<string | null> {
    const { organization_id } = event as { organization_id: string };
    return loadPinnablePenaltyRulesetVersion(this.supabase, rulesetId, organization_id);
  }

  // ── Events ───────────────────────────────────────────────────────────────────

  async listEvents(query: EventQueryDto) {
    // Spectators poll this endpoint every ~30 s — bound the payload so a
    // 1000-event deploy doesn't ship 1000 rows per poll. Default + max =
    // 100. The cursor enables follow-on pagination by start_date when the
    // FE adds a "load more" affordance.
    const limit = Math.min(query.limit ?? 100, 100);

    // Weapon lives on tournaments, so filtering by it needs an inner embed.
    // Resolve the slug FIRST: an unknown one short-circuits to an empty list
    // without touching events.
    let weaponName: string | null = null;
    if (query.weapon) {
      weaponName = await this.resolveWeaponSlug(query.weapon);
      if (!weaponName) return [];
    }

    // PostgREST resource embedding is a lateral join returning a nested array,
    // NOT a row-multiplying join: an event with three matching tournaments is
    // still one row, so `.limit()` keeps meaning "events". `!inner` drops
    // events whose embed comes back empty.
    const select = weaponName
      ? '*, organizations(name, slug, logo_url, brand_color), tournaments!inner(weapon, status)'
      : '*, organizations(name, slug, logo_url, brand_color)';

    let q = this.supabase.service
      .from('events')
      .select(select)
      .order('start_date', { ascending: false })
      .limit(limit);

    // A page over many Events shows public things only, for everyone (rulings 129, 163): a draft
    // Event is never listed, whatever `status` asks for — `?status=draft` lists nothing.
    if (query.status && query.status !== 'all') {
      q = q.eq('status', query.status).neq('status', 'draft') as typeof q;
    } else q = q.in('status', ['published', 'running', 'completed']) as typeof q;

    // Test events never appear on public surfaces. Club events DO — they are
    // public, they just never count toward rankings or career stats.
    // Predicate text matches idx_events_status_start_date (0162) exactly, so
    // the planner can use the partial index.
    q = q.neq('event_kind', 'test') as typeof q;

    if (query.organizationId) q = q.eq('organization_id', query.organizationId) as typeof q;

    if (query.cursor) q = q.lt('start_date', query.cursor) as typeof q;

    // Through a public Tournament only: a draft one's weapon is not the Event's yet.
    if (weaponName) {
      q = q
        .eq('tournaments.weapon', weaponName)
        .in('tournaments.status', [...PUBLIC_TOURNAMENT_STATUSES]) as typeof q;
    }

    if (query.country) q = q.ilike('country', query.country) as typeof q;

    // Overlap, not containment: a three-day event should surface when the user
    // asks for any single day inside it. The columns are DATE (0223) and the
    // DTO admits calendar days only, so day against day is exact (`overlapsWindow`).
    if (query.from) q = q.gte('end_date', query.from) as typeof q;
    if (query.to) q = q.lte('start_date', query.to) as typeof q;

    if (query.q) {
      const clauses = await this.buildFreeTextClauses(query.q);
      if (clauses.length > 0) q = q.or(clauses.join(',')) as typeof q;
    }

    const { data, error } = await q;
    if (error) throw new Error(`events read failed: ${error.message}`);
    // Double cast: the select string is now built at runtime (the weapon filter
    // appends an embed), so supabase-js's literal-type select parser resolves
    // it to a ParserError rather than a row shape. Runtime is unaffected.
    const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
    if (rows.length === 0) return rows;

    // Enrich with tournament_count so the public home page can show
    // 'N tournaments' per row without a per-event roundtrip. Also
    // collect each tournament's id so we can resolve the per-event
    // league list in one follow-up batch. Public Tournaments only: a draft
    // one is not counted, and its league is not the Event's (ruling 163).
    const eventIds = rows.map((r) => r['id'] as string);
    const { data: tournRows, error: tournErr } = await this.supabase.service
      .from('tournaments')
      .select('id, event_id')
      .in('event_id', eventIds)
      .in('status', [...PUBLIC_TOURNAMENT_STATUSES]);
    if (tournErr) throw new Error(`tournaments read failed: ${tournErr.message}`);
    const countByEvent = new Map<string, number>();
    const eventByTournament = new Map<string, string>();
    for (const t of (tournRows ?? []) as Array<{ id: string; event_id: string }>) {
      countByEvent.set(t.event_id, (countByEvent.get(t.event_id) ?? 0) + 1);
      eventByTournament.set(t.id, t.event_id);
    }

    const leaguesByEvent = await this.readLeaguesByEvent(eventByTournament);

    return rows.map((row) => {
      const id = row['id'] as string;
      const leagueMap = leaguesByEvent.get(id);
      // Drop the `tournaments` key the weapon filter's !inner embed injects.
      // tournament_count is already computed from its own query above, so the
      // embed is a filter mechanism only — leaving it in would make the public
      // payload shape depend on which filters happened to be applied.
      const { tournaments: _weaponFilterEmbed, ...rest } = row;
      return {
        ...rest,
        tournament_count: countByEvent.get(id) ?? 0,
        leagues: leagueMap ? Array.from(leagueMap.values()) : [],
      };
    });
  }

  /**
   * Project the linked-league list onto each event row so the public
   * Upcoming table can render a "League" cell without a per-event
   * roundtrip. Goes via league_tournament_links (status='approved')
   * → leagues. We dedupe per event so an event whose two tournaments
   * join the same league shows the league once. `eventByTournament` holds the
   * public Tournaments only, so a draft one's league is not the Event's. Only a
   * published, publicly visible league is named, as on every public league page
   * (ruling 88): a draft or private one answers as no link.
   */
  private async readLeaguesByEvent(
    eventByTournament: Map<string, string>,
  ): Promise<Map<string, Map<string, { id: string; name: string; slug: string }>>> {
    const tournamentIds = Array.from(eventByTournament.keys());
    const leaguesByEvent = new Map<
      string,
      Map<string, { id: string; name: string; slug: string }>
    >();
    if (tournamentIds.length === 0) return leaguesByEvent;
    const { data: linkRows, error: linkErr } = await this.supabase.service
      .from('league_tournament_links')
      .select('tournament_id, leagues(id, name, slug, status, public_visibility)')
      .eq('status', 'approved')
      .in('tournament_id', tournamentIds);
    if (linkErr) throw new Error(`league links read failed: ${linkErr.message}`);
    type LinkRow = {
      tournament_id: string;
      leagues:
        | { id: string; name: string; slug: string }
        | Array<{ id: string; name: string; slug: string }>
        | null;
    };
    for (const link of (linkRows ?? []) as LinkRow[]) {
      const eventId = eventByTournament.get(link.tournament_id);
      if (!eventId) continue;
      const embed = link.leagues;
      const league = Array.isArray(embed) ? embed[0] : embed;
      if (!league || !isPublicLeague(league)) continue;
      if (!leaguesByEvent.has(eventId)) leaguesByEvent.set(eventId, new Map());
      leaguesByEvent
        .get(eventId)!
        .set(league.id, { id: league.id, name: league.name, slug: league.slug });
    }
    return leaguesByEvent;
  }

  /**
   * Resolve a weapon_catalog slug to its canonical NAME.
   *
   * tournaments.weapon stores the catalog name as free text, canonicalised on
   * write by resolveCatalogWeapon — so an exact `.eq` on the name is both
   * correct and indexable, where an ilike would not be.
   *
   * Returns null for an unknown slug; the caller turns that into an empty
   * result rather than a 400.
   */
  private async resolveWeaponSlug(slug: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('weapon_catalog')
      .select('name')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw databaseFailed('the read of weapon_catalog', error);
    return (data as { name?: string } | null)?.name ?? null;
  }

  /**
   * Build the `.or()` clause list for a free-text search.
   *
   * PostgREST cannot express `parent.col ILIKE x OR child.col ILIKE x` — `.or()`
   * with a referencedTable applies WITHIN the embed, and there is no cross-table
   * OR. So the organiser-name term is resolved to a bounded id list first and
   * folded in as `organization_id.in.(...)`.
   *
   * The 50-id cap is what makes this safe where the same trick would not be for
   * tournaments: supabase-js issues a GET, so the id list rides in the query
   * string. organizations is a small table and the cap keeps the URI short;
   * matching thousands of tournaments the same way would hit a 414.
   *
   * sanitizePostgrestFilterValue is NOT optional here — a `,` or `)` in the
   * user's term would otherwise close the `in.()` list early and inject a
   * sibling filter, which is exactly the injection that helper exists to stop.
   */
  private async buildFreeTextClauses(rawTerm: string): Promise<string[]> {
    const term = sanitizePostgrestFilterValue(rawTerm);
    if (!term) return [];

    const clauses = [`name.ilike.%${term}%`, `city.ilike.%${term}%`, `country.ilike.%${term}%`];

    const { data: orgRows, error: orgRowsError } = await this.supabase.service
      .from('organizations')
      .select('id')
      .ilike('name', `%${term}%`)
      .limit(50);
    if (orgRowsError) throw databaseFailed('the read of organizations', orgRowsError);
    const orgIds = ((orgRows ?? []) as Array<{ id: string }>).map((o) => o.id);
    // UUIDs contain no PostgREST metacharacter, so they can't break the list.
    if (orgIds.length > 0) clauses.push(`organization_id.in.(${orgIds.join(',')})`);

    return clauses;
  }

  async listOrgEvents(orgId: string, userId: string) {
    await this.orgs.assertOrgRole(orgId, userId, 'scorekeeper');
    const { data, error } = await this.supabase.service
      .from('events')
      .select('*, organizations(name, slug)')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false });
    if (error) throw databaseFailed('the read of events', error);
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    if (rows.length === 0) return rows;

    // Enrich with creator display names + tournament counts.
    const creatorIds = Array.from(
      new Set(
        rows
          .map((row) => row['created_by_user_id'] as string | null)
          .filter((id): id is string => !!id),
      ),
    );
    const nameByUser = await this.resolveUserNames(creatorIds);

    const eventIds = rows.map((row) => row['id'] as string);
    const tournamentCountByEvent = new Map<string, number>();
    const tournamentToEvent = new Map<string, string>();
    // Events with a team Tournament: the organiser's menu offers "Teams" for those alone. The
    // phases their Tournaments' formats use (S3): the menu hides an entry none uses. Every row: the
    // menu acts on it, and PostgREST can cut a read at 1000 rows without a word.
    const eventsWithTeams = new Set<string>();
    const phaseUsesByEvent = new Map<string, EventPhaseUses>();
    if (eventIds.length > 0) {
      const tournRows = await readEveryRowOfListOrFault<{
        id: string;
        event_id: string;
        entrant_kind: string;
        format_json: unknown;
      }>('the read of tournaments', eventIds, (piece) =>
        this.supabase.service
          .from('tournaments')
          .select('id, event_id, entrant_kind, format_json')
          .in('event_id', piece),
      );
      for (const t of tournRows) {
        tournamentCountByEvent.set(t.event_id, (tournamentCountByEvent.get(t.event_id) ?? 0) + 1);
        if (t.id) tournamentToEvent.set(t.id, t.event_id);
        if (t.entrant_kind === 'team') eventsWithTeams.add(t.event_id);
        const uses = phaseUsesByEvent.get(t.event_id);
        // Ruling 69: a damaged format fails its own row, never the club's list; it counts as every
        // phase, so the menu leads to its pages, which say the fault.
        const format = formatOrDamaged(t.format_json);
        if (format === 'damaged') {
          this.logger.error(`Tournament ${t.id} stores a format that is no format (ruling 69)`);
        }
        phaseUsesByEvent.set(t.event_id, withFormatUses(uses, format));
      }
    }

    // Distinct-person count per event. Same person registered to two
    // tournaments in the same event counts once. Filtered to
    // registered/checked_in to match `assertCapacity` semantics — the
    // events list should reflect "people who'll actually show up",
    // not pending withdrawn rows.
    const tournamentIds = Array.from(tournamentToEvent.keys());
    const distinctPeopleByEvent = new Map<string, Set<string>>();
    if (tournamentIds.length > 0) {
      const { data: regRows, error: regErr } = await this.supabase.service
        .from('registrations')
        .select('tournament_id, person_id')
        .in('tournament_id', tournamentIds)
        .in('status', ['registered', 'checked_in']);
      if (regErr) throw databaseFailed('the read of registrations', regErr);
      for (const r of (regRows ?? []) as Array<{
        tournament_id: string;
        person_id: string | null;
      }>) {
        const evId = tournamentToEvent.get(r.tournament_id);
        if (!evId || !r.person_id) continue;
        const set = distinctPeopleByEvent.get(evId) ?? new Set<string>();
        set.add(r.person_id);
        distinctPeopleByEvent.set(evId, set);
      }
    }

    // Which events have at least one recorded result (a match past
    // `scheduled`). Same teardown rule as the hard-delete guard
    // (assertNoRecordedResults): generated-but-unplayed schedules are safe to
    // hard-delete; any non-scheduled match means hard delete is forbidden and
    // the event must go through the deletion-request flow instead. Surfacing
    // this lets the events list show "Request deletion" upfront rather than
    // letting the operator fail a hard delete.
    const eventsWithResults = new Set<string>();
    if (tournamentIds.length > 0) {
      const { data: phaseRows, error: phaseErr } = await this.supabase.service
        .from('phases')
        .select('id, tournament_id')
        .in('tournament_id', tournamentIds);
      if (phaseErr) throw databaseFailed('the read of phases', phaseErr);
      const phaseToEvent = new Map<string, string>();
      for (const p of (phaseRows ?? []) as Array<{ id: string; tournament_id: string }>) {
        const evId = tournamentToEvent.get(p.tournament_id);
        if (evId) phaseToEvent.set(p.id, evId);
      }
      const phaseIds = Array.from(phaseToEvent.keys());
      if (phaseIds.length > 0) {
        const { data: matchRows, error: matchErr } = await this.supabase.service
          .from('matches')
          .select('phase_id')
          .in('phase_id', phaseIds)
          .neq('status', 'scheduled');
        if (matchErr) throw databaseFailed('the read of matches', matchErr);
        for (const m of (matchRows ?? []) as Array<{ phase_id: string }>) {
          const evId = phaseToEvent.get(m.phase_id);
          if (evId) eventsWithResults.add(evId);
        }
      }
    }

    return rows.map((row) => {
      const creatorId = row['created_by_user_id'] as string | null;
      const evId = row['id'] as string;
      return {
        ...row,
        created_by_user_name: creatorId ? (nameByUser.get(creatorId) ?? null) : null,
        tournament_count: tournamentCountByEvent.get(evId) ?? 0,
        participant_count: distinctPeopleByEvent.get(evId)?.size ?? 0,
        has_recorded_results: eventsWithResults.has(evId),
        hasTeamTournament: eventsWithTeams.has(evId),
        // Null: no Tournament yet, so nothing to hide by (spec, "My calls" 6).
        phaseUses: phaseUsesByEvent.get(evId) ?? null,
      };
    });
  }

  /**
   * Batch-resolve user_ids to display names. First-found wins across:
   *   1. global_persons (given_name + family_name) — covers organisers
   *      who self-claimed a fighter record.
   *   2. auth admin getUserById — covers org admins who created events
   *      but have no global_persons row. Reads user_metadata.display_name
   *      then falls back to email. This mirrors the precedent in
   *      admin-users.service.ts:normalizeDisplayName.
   * auth.users is GoTrue-only and not joinable from SQL, so the second
   * step is a per-id round-trip — kept narrow by only resolving ids that
   * step 1 missed.
   */
  private async resolveUserNames(userIds: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (userIds.length === 0) return map;
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('claimed_by_user_id, given_name, family_name')
      .in('claimed_by_user_id', userIds);
    if (error) throw databaseFailed('the read of global_persons', error);
    for (const row of (data ?? []) as Array<{
      claimed_by_user_id: string | null;
      given_name: string;
      family_name: string;
    }>) {
      const uid = row.claimed_by_user_id;
      if (!uid || map.has(uid)) continue;
      const name = `${row.given_name ?? ''} ${row.family_name ?? ''}`.trim();
      if (name) map.set(uid, name);
    }
    for (const uid of userIds) {
      if (map.has(uid)) continue;
      const name = await this.resolveAuthDisplayName(uid);
      if (name) map.set(uid, name);
    }
    return map;
  }

  private async resolveAuthDisplayName(userId: string): Promise<string | null> {
    try {
      const { data, error } = await this.supabase.service.auth.admin.getUserById(userId);
      if (error || !data?.user) return null;
      const meta = (data.user.user_metadata ?? {}) as Record<string, unknown>;
      const displayName =
        typeof meta['display_name'] === 'string' ? meta['display_name'].trim() : '';
      if (displayName) return displayName;
      return data.user.email ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The one public slug→event resolver: `GET /events/:slug` plus the three
   * internal callers below (standings, pools-with-matches, participants). It is
   * therefore also the one place a visibility rule has to go to cover all four
   * — hence the `resolveUserId` parameter, threaded from each controller.
   *
   * That parameter is REQUIRED, not optional-defaulting-to-anonymous: an
   * optional default is fail-open by omission, which is the exact shape of the
   * defect this closes. Required makes every call site a compiler error that
   * has to be answered — which is how the two server-side callers in
   * event-stats and the AI recap were found at all.
   */
  async getEventBySlug(slug: string, resolveUserId: () => Promise<string>) {
    const query = this.supabase.service
      .from('events')
      // The embedded lices carry their venue + area so the public display
      // hub can group the picker by hall without a second round-trip —
      // /events/:eventId/lices has the same join but is UUID-gated, and
      // this resolver is the slug-addressed one.
      //
      // Kept as ONE string literal on purpose: supabase-js parses the select
      // at the type level, and splitting it across a `+` collapses the row
      // type to GenericStringError at every call site.
      // prettier-ignore
      .select(
        '*, organizations(name, slug, logo_url, brand_color), themes(*), lices(*, venues(id, name), venue_areas(id, name))',
      );
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(slug);
    const { data, error } = await (
      isUuid ? query.eq('id', slug) : query.eq('slug', slug)
    ).maybeSingle();

    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException(`Event "${slug}" not found`);
    // ONE rule for an Event the public may not see, a draft or a TEST Event
    // alike (`isPublicEvent`): a member of its club reads it, everybody else is
    // told it does not exist. A test Event was refused here for its own club
    // too, before the gate could ask, so that club's public pages of it said
    // "not found" (operator ruling, 2026-10-13). Club events are fully public.
    //
    // This row is `select('*')`, which is where the id that unlocks every
    // eventId-addressed read comes from. The gate uses the row already
    // fetched, so it costs no extra round-trip.
    //
    // `slug` and not the id as the 404 ref, so a hidden event and an unknown
    // slug answer identically. Passing the id would hand back exactly the
    // secret this gate exists to keep.
    const row = data as { status: string; organization_id: string; event_kind: string | null };
    await assertCanReadEventRow(
      { supabase: this.supabase, orgs: this.orgs },
      slug,
      { status: row.status, organization_id: row.organization_id, event_kind: row.event_kind },
      resolveUserId,
    );
    return data;
  }

  async createEvent(orgId: string, dto: CreateEventDto, userId: string) {
    // Verify user is a member of the organization
    await this.orgs.assertOrgRole(orgId, userId, 'admin');

    // An Event of any club holding the address refuses it (ruling 1052).
    const db = this.supabase.service;
    if (await eventSlugTaken(db, dto.slug)) throw await eventSlugTakenRefusal(db, dto.slug, orgId);
    if (dto.endDate < dto.startDate) throw new BadRequestException(END_BEFORE_START);

    const { data, error } = await this.supabase.service
      .from('events')
      .insert({
        organization_id: orgId,
        slug: dto.slug,
        name: dto.name.trim(),
        start_date: dto.startDate,
        end_date: dto.endDate,
        city: dto.city ?? null,
        country: dto.country ?? null,
        timezone: dto.timezone ?? DEFAULT_EVENT_TIMEZONE,
        public_landing_md: dto.publicLandingMd ?? null,
        status: 'draft',
        event_kind: dto.eventKind ?? DEFAULT_EVENT_KIND,
        created_by_user_id: userId,
      })
      .select('*')
      .single();

    if (error) throw await eventWriteRefusal(db, error, dto.slug, orgId);
    return data;
  }

  async updateEvent(eventId: string, dto: UpdateEventDto, userId: string) {
    const event = await this.getEventById(eventId);
    const orgId = (event as { organization_id: string }).organization_id;
    await this.orgs.assertOrgRole(orgId, userId, 'admin');

    const updates: EventWrite = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.slug !== undefined) {
      // The create's check (ruling 1052), but the Event itself does not count: saving its own
      // address again is no conflict.
      const db = this.supabase.service;
      if (await eventSlugTaken(db, dto.slug, eventId))
        throw await eventSlugTakenRefusal(db, dto.slug, orgId);
      updates['slug'] = dto.slug;
    }
    if (dto.city !== undefined) updates['city'] = dto.city;
    if (dto.country !== undefined) updates['country'] = dto.country;
    // One end alone meets the stored other end. Only the ends sent are written: a second
    // organiser moving the other end meanwhile meets 0223's CHECK, not a stale copy.
    const stored = event as { start_date: string; end_date: string };
    if ((dto.endDate ?? stored.end_date) < (dto.startDate ?? stored.start_date))
      throw new BadRequestException(END_BEFORE_START);
    if (dto.startDate !== undefined) updates['start_date'] = dto.startDate;
    if (dto.endDate !== undefined) updates['end_date'] = dto.endDate;
    if (dto.timezone !== undefined) updates['timezone'] = dto.timezone;
    if (dto.publicLandingMd !== undefined) updates['public_landing_md'] = dto.publicLandingMd;
    if (dto.status !== undefined) updates['status'] = dto.status;
    if (dto.logoUrl !== undefined) updates['logo_url'] = dto.logoUrl;
    if (dto.aiSpendCapEur !== undefined) updates['ai_spend_cap_eur'] = dto.aiSpendCapEur;
    if (dto.eventKind !== undefined) updates['event_kind'] = dto.eventKind;
    if (dto.photoMode !== undefined) updates['photo_mode'] = dto.photoMode;
    if (dto.workshopSelfJoin !== undefined) updates['workshop_self_join'] = dto.workshopSelfJoin;

    const previousKind = asEventKind((event as { event_kind?: string }).event_kind);
    const nextKind = dto.eventKind ?? previousKind;
    // League contributions track *stats eligibility*, not the raw kind: a
    // test↔club flip changes nothing (neither is rated), so it must not trigger
    // a pointless full-event recompute.
    const statsEligibilityChanged = countsTowardStats(previousKind) !== countsTowardStats(nextKind);

    // Any status but draft makes the Event public (a draft may skip `published`, ruling 189). A
    // caller may send a status the Event already has, so this is a first publish only when the
    // compare-and-set says so.
    const { row: data, firstPublish } =
      dto.status !== undefined && dto.status !== 'draft'
        ? await this.writePublishedEvent(eventId, updates, orgId)
        : { row: await this.writeEvent(eventId, updates, orgId), firstPublish: null };
    // Before the recompute, which may throw: the status and the first-publish stamp are already
    // written, so nothing would ever send these again.
    await this.afterEventStatus(eventId, event, dto.status, firstPublish);
    // Recompute league standings on completion, and whenever stats eligibility
    // changes (standard ↔ test|club) — the league gate
    // (computeTournamentContributions) writes empty contributions for a now-
    // unrated event, so recompute drops its rows from league_tournament_results
    // + rankings, and re-adds them on the way back. Self-healing in both
    // directions. Fighter stats need no action: compact_fighter_stats (0162) and
    // the fighters.service career filters read event_kind live, so a kind change
    // is reflected on the next request.
    //
    // An Event that completes completes every Tournament still open (ruling 892), before the
    // recompute reads them; silently when it went straight from draft (old news, ruling 190).
    // Not best effort, as the results notice it sends: a failure fails the save, the failed
    // Tournament's status goes back, and saving again completes and announces it. An Event put
    // back from completed runs again each Tournament that has a bout left.
    const wasStatus = (event as { status?: string }).status;
    if (dto.status === 'completed') {
      try {
        await this.tournamentCompletion?.completeOpenTournaments(eventId, {
          announce: wasStatus !== 'draft',
        });
      } catch (failure) {
        // Left completed, the next save would not know that nobody was ever told of this Event.
        if (wasStatus === 'draft') await this.closeUndone(eventId, firstPublish);
        throw failure;
      }
    } else if (
      wasStatus === 'completed' &&
      (dto.status === 'published' || dto.status === 'running')
    ) {
      await this.tournamentCompletion?.reopenUnfinishedOfEvent(eventId);
    }
    if (dto.status === 'completed' || statsEligibilityChanged) {
      await this.leagues?.recomputeForEvent(eventId);
    }
    return data;
  }

  async publishEvent(eventId: string, userId: string) {
    const event = await this.getEventById(eventId);
    const orgId = (event as { organization_id: string }).organization_id;
    await this.orgs.assertOrgRole(orgId, userId, 'admin');
    const move = statusSwitch('events', (event as { status?: unknown }).status, 'published');

    const { row, firstPublish } = await this.writePublishedEvent(
      eventId,
      { status: 'published', updated_at: new Date().toISOString() },
      orgId,
      move,
    );
    await this.afterEventStatus(eventId, event, 'published', firstPublish);
    return row;
  }

  /** A draft Event whose close stopped half way is a draft again, never published if it was not. */
  private async closeUndone(eventId: string, firstPublish: string | null): Promise<void> {
    const { error } = await this.supabase.service
      .from('events')
      .update({ status: 'draft', ...(firstPublish ? { first_published_at: null } : {}) })
      .eq('id', eventId)
      .eq('status', 'completed');
    if (error) reportDatabaseFault('the write of events', error, 'EventsService');
  }

  /**
   * Writes `updates`, which set a status other than draft. Compare-and-set on first_published_at:
   * the first write stamps it only while it is still null, so exactly one publish in the Event's
   * life gets its row back there and may be announced. A republish next month, or a save
   * that sends the status the Event has, must not re-spam every follower. Two saves at once: SQL
   * gives the row to one of them. Already published once: the second write, without the stamp.
   * The stamp is the write's own `updated_at`, which the type makes every caller pass: without it
   * the stamp would drop out of the body and every publish would announce. With `move` (the
   * Publish button), both writes match only the status it moves from (`event-status-switch.ts`).
   */
  private async writePublishedEvent(
    eventId: string,
    updates: EventWrite,
    orgId: string,
    move?: StatusSwitch,
  ) {
    let write = this.supabase.service
      .from('events')
      .update({ ...updates, first_published_at: updates.updated_at })
      .eq('id', eventId)
      .is('first_published_at', null);
    if (move) write = write.eq('status', move.from);
    const { data: first, error } = await write.select('*').maybeSingle();
    if (error) throw await this.writeRefusal(error, updates, orgId);
    if (first) return { row: first, firstPublish: updates.updated_at };
    const row = move
      ? await writeStatusSwitch(this.supabase.service, move, eventId, updates)
      : await this.writeEvent(eventId, updates, orgId);
    return { row, firstPublish: null };
  }

  private async writeEvent(eventId: string, updates: Record<string, unknown>, orgId: string) {
    const { data, error } = await this.supabase.service
      .from('events')
      .update(updates)
      .eq('id', eventId)
      .select('*')
      .single();
    if (error) throw await this.writeRefusal(error, updates, orgId);
    return data;
  }

  /** A refused write: an address another save took meanwhile is the 409 (ruling 1052). */
  private writeRefusal(
    error: { code?: string; message?: string },
    updates: Record<string, unknown>,
    orgId: string,
  ): Promise<Error> {
    const slug = typeof updates['slug'] === 'string' ? updates['slug'] : undefined;
    return eventWriteRefusal(this.supabase.service, error, slug, orgId);
  }

  /**
   * After an Event's status write, when it went to published or running: its first publish is
   * announced (ruling 189), and a draft resends the lock messages the send gate dropped while it
   * was one (186), those of a completed Tournament left out (193). Straight to completed or
   * archived is old news: nobody is told (190), though it still counts as announced.
   */
  private async afterEventStatus(
    eventId: string,
    before: { status?: unknown },
    next: string | undefined,
    firstPublish: string | null,
  ): Promise<void> {
    await endPresentationsOfOverEvent(this.supabase.service, eventId, next, this.logger);
    if (!isLive(next)) return;
    if (firstPublish) await this.announceFirstPublish(eventId, firstPublish);
    if (before.status === 'draft') await this.resendLockMessages(eventId, null);
  }

  /**
   * After a Tournament's status write: a draft that goes to published or running resends the lock
   * messages the send gate dropped while it was one (ruling 186), and completing it publishes its
   * results, or tells the organisers that they wait for them (`announce`). A draft marked completed sends the results only: its duties are over (191).
   */
  private async afterTournamentStatus(
    before: { id: string; event_id: string; status?: unknown },
    next: string | undefined,
  ): Promise<void> {
    if (before.status === 'draft' && isLive(next)) {
      await this.resendLockMessages(before.event_id, before.id);
    }
    // Not best effort, and asked on every save as completed (ruling 192): a failure fails the
    // save, which is written, so the organiser saves again and that save sends the missed notices
    // (a sent one is held for a day). A draft or test Event tells nobody (rulings 196, 197).
    if (next !== 'completed') return;
    if (this.tournamentCompletion) await this.tournamentCompletion.announce(before.id);
    else await this.notificationEvents.resultsPublished(before.id);
  }

  /** Best effort, as the first-publish announcement: the publish stands whatever the sending does. */
  private async resendLockMessages(eventId: string, tournamentId: string | null): Promise<void> {
    try {
      await this.notificationEvents.lockedDutiesPublished(eventId, tournamentId);
    } catch (err) {
      this.logger.error(
        `Failed to resend the lock messages of ${tournamentId ?? eventId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Notify the organiser's followers about a newly published event.
   *
   * Wrapped so a notification failure can never fail the publish: the operator
   * pressed "publish", and the event IS published — losing the announcement is
   * a far smaller harm than a 500 that makes them think it did not work.
   *
   * The stamp is given back then, so the next save or publish announces the Event: kept, nobody
   * was ever told. Only this publish's own `stamp` is taken off.
   */
  private async announceFirstPublish(eventId: string, stamp: string): Promise<void> {
    try {
      await this.notificationEvents.organizerPublishedEvent(eventId);
    } catch (err) {
      this.logger.error(
        `Failed to announce first publish of event ${eventId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      const { error } = await this.supabase.service
        .from('events')
        .update({ first_published_at: null })
        .eq('id', eventId)
        .eq('first_published_at', stamp);
      if (error) reportDatabaseFault('the write of events', error, 'EventsService');
    }
  }

  async unpublishEvent(eventId: string, userId: string) {
    const event = await this.getEventById(eventId);
    const orgId = (event as { organization_id: string }).organization_id;
    await this.orgs.assertOrgRole(orgId, userId, 'admin');
    const move = statusSwitch('events', (event as { status?: unknown }).status, 'draft');

    const updates = { status: 'draft', updated_at: new Date().toISOString() };
    return writeStatusSwitch(this.supabase.service, move, eventId, updates);
  }

  async getEventDashboardStats(eventId: string, userId: string) {
    const event = (await this.getEventById(eventId)) as {
      id: string;
      organization_id: string;
      status: string;
      name?: string;
      slug?: string;
      start_date?: string;
      end_date?: string;
      city?: string | null;
      country?: string | null;
      logo_url?: string | null;
      event_kind?: string | null;
    };
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');

    const tournaments = await this.getEventTournaments(eventId);
    const tournamentIds = tournaments.map((tournament) => tournament.id);
    const [registrations, persons, qualificationRows, refereeCounts, phases, workshops, teams] =
      await Promise.all([
        readRegistrationsOf(this.supabase.service, tournamentIds),
        this.getEventPersons(eventId),
        this.getRefereeQualificationPersons(eventId),
        this.countTournamentRefereeAssignments(eventId, tournamentIds),
        this.getPhasesForTournaments(tournamentIds),
        // A Workshops-only club's overview shows these in place of the fighter cards (slice 2.7).
        readWorkshopTotals(this.supabase.service, eventId),
        readTeamsOf(this.supabase.service, tournaments),
      ]);
    const globalByPersonId = new Map(persons.map((person) => [person.id, person.global_person_id]));
    const counts = entrantCountsOf(tournaments, registrations, teams);

    // Null-aware sum: if every tournament is uncapped the total
    // stays null so the FE can drop the " / N" suffix.
    const sumNullable = (values: Array<number | null>): number | null => {
      const capped = values.filter((v): v is number => v != null);
      return capped.length === 0 ? null : capped.reduce((a, b) => a + b, 0);
    };
    // Fighters only: a team Tournament's cap counts teams, and the total it is shown against
    // (`registeredFighters`) counts Fighters.
    const totalMaxParticipants = sumNullable(
      tournaments.filter((t) => t.entrant_kind !== 'team').map((t) => t.max_participants),
    );
    const totalMaxWaitlist = sumNullable(tournaments.map((t) => t.max_waitlist));
    const totalWaitlistedFighters = [...counts.values()].reduce((a, b) => a + b.waitlisted, 0);

    const representedClubIds = new Set(
      persons.map((person) => person.club_id).filter((clubId): clubId is string => Boolean(clubId)),
    );

    // Index phases by tournament. A tournament has one Pool phase per pool round (0313) and at
    // most one phase of each other kind, and all three can coexist: pools → Swiss → bracket is a
    // valid three-stage tournament (decision 10).
    const poolPhasesByTournament = new Map<string, string[]>();
    const swissPhaseByTournament = new Map<
      string,
      { id: string; config_json: Record<string, unknown> | null }
    >();
    const elimPhaseByTournament = new Map<
      string,
      { id: string; type: string; config_json: Record<string, unknown> | null }
    >();
    for (const phase of phases) {
      if (phase.type === 'pool') {
        const rounds = poolPhasesByTournament.get(phase.tournament_id) ?? [];
        poolPhasesByTournament.set(phase.tournament_id, [...rounds, phase.id]);
      } else if (phase.type === 'swiss') {
        swissPhaseByTournament.set(phase.tournament_id, {
          id: phase.id,
          config_json: phase.config_json,
        });
      } else if (phase.type === 'single_elim' || phase.type === 'double_elim') {
        elimPhaseByTournament.set(phase.tournament_id, {
          id: phase.id,
          type: phase.type,
          config_json: phase.config_json,
        });
      }
    }

    // Count pools per pool-phase (single batched query bounded by the
    // number of tournaments that already generated their pool phase).
    const poolPhaseIds = Array.from(poolPhasesByTournament.values()).flat();
    const poolCountByPhase = new Map<string, number>();
    if (poolPhaseIds.length > 0) {
      const { data: poolRows, error: poolsErr } = await this.supabase.service
        .from('pools')
        .select('id, phase_id')
        .in('phase_id', poolPhaseIds);
      if (poolsErr) throw databaseFailed('the read of pools', poolsErr);
      for (const row of (poolRows ?? []) as Array<{ phase_id: string }>) {
        poolCountByPhase.set(row.phase_id, (poolCountByPhase.get(row.phase_id) ?? 0) + 1);
      }
    }

    return {
      event: {
        id: event.id,
        name: event.name ?? null,
        slug: event.slug ?? null,
        status: event.status,
        startDate: event.start_date ?? null,
        endDate: event.end_date ?? null,
        city: event.city ?? null,
        country: event.country ?? null,
        logoUrl: event.logo_url ?? null,
        // The overview card says whether the public sees the Event: a test Event is hidden.
        eventKind: asEventKind(event.event_kind),
      },
      totals: {
        tournaments: tournaments.length,
        registeredFighters: registrations.filter((registration) => {
          const status = registration.status ?? '';
          return !['withdrawn', 'disqualified', 'waitlist'].includes(status);
        }).length,
        waitlistedFighters: totalWaitlistedFighters,
        maxParticipants: totalMaxParticipants,
        maxWaitlist: totalMaxWaitlist,
        uniqueFighters: countUniqueActiveFighters(registrations, globalByPersonId),
        uniqueReferees: countDistinctPersonIds(qualificationRows),
        clubsRepresented: representedClubIds.size,
      },
      workshops,
      tournaments: tournaments.map((tournament) => {
        const poolRounds = poolPhasesByTournament.get(tournament.id) ?? [];
        const swissPhase = swissPhaseByTournament.get(tournament.id);
        const elimPhase = elimPhaseByTournament.get(tournament.id);
        const bracketSize = elimPhase
          ? ((elimPhase.config_json?.['bracketSize'] as number | undefined) ?? null)
          : null;
        return {
          id: tournament.id,
          name: tournament.name,
          slug: tournament.slug,
          status: tournament.status,
          color: tournament.color ?? null,
          rulesetCode: tournament.ruleset_code ?? null,
          // Every round's Pools (0313): round 2's go on counting after round 1's.
          poolCount: poolRounds.reduce((sum, id) => sum + (poolCountByPhase.get(id) ?? 0), 0),
          // The CONFIGURED round count, not the rounds generated so far: the
          // overview answers "how long is this format", and a Swiss phase on
          // the morning of the event has exactly one round in the table.
          swissRoundCount: swissPhase
            ? (parseSwissConfig(swissPhase.config_json)?.roundCount ?? null)
            : null,
          bracketSize,
          eliminationType: elimPhase ? elimPhase.type : null,
          entrantKind: tournament.entrant_kind,
          // Counted against `maxParticipants`: active Registrations, or a team Tournament's teams
          // still in (ruling 1347).
          entrantCount: counts.get(tournament.id)?.entrants ?? 0,
          waitlistedCount: counts.get(tournament.id)?.waitlisted ?? 0,
          maxParticipants: tournament.max_participants ?? null,
          maxWaitlist: tournament.max_waitlist ?? null,
          assignedRefereeCount: refereeCounts.get(tournament.id) ?? 0,
        };
      }),
    };
  }

  /**
   * Readiness pre-flight for an event: what still stands between it and being
   * runnable, per tournament. The rules live in `event-readiness.ts`; this
   * method only gathers the rows they judge.
   *
   * A SEPARATE read from `getEventDashboardStats` on purpose. That method is
   * already long and carries the whole dashboard payload; the readiness panel
   * loads on its own, and the publish flow wants the checklist without any of
   * the rest. Same `scorekeeper` gate — readiness is organiser-only detail.
   */
  async getEventReadiness(eventId: string, userId: string) {
    const event = (await this.getEventById(eventId)) as {
      id: string;
      organization_id: string;
      status: string;
    };
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');

    const rows = await this.loadReadinessRows(eventId);
    return {
      eventId: event.id,
      eventStatus: event.status,
      tournaments: rows.tournaments.map(({ id, name }) => ({ id, name })),
      ...computeEventReadiness(buildReadinessSnapshot(rows)),
      // What closing the Event would leave without a result (UX U10).
      openBouts: rows.matches.filter((m) => !['completed', 'voided'].includes(m.status ?? ''))
        .length,
    };
  }

  /** The rows the readiness rules judge. Gathering only — no rules here. */
  private async loadReadinessRows(eventId: string): Promise<ReadinessRows> {
    const tournaments = await this.getEventTournaments(eventId);
    const tournamentIds = tournaments.map((tournament) => tournament.id);
    const db = this.supabase.service;
    const [registrations, phases, liceIds, persons, teams, teamRules, scoredLiceIds] =
      await Promise.all([
        readRegistrationsOf(this.supabase.service, tournamentIds),
        this.getPhasesForTournaments(tournamentIds),
        this.getEventLiceIds(eventId),
        // Gated on there being something to register FOR: with no tournaments
        // there are no active registrations, the roster-quality rules omit
        // themselves, and this would be a round trip for an answer nothing reads.
        tournamentIds.length === 0 ? [] : this.getRosterQualityRows(eventId),
        readTeamsOf(this.supabase.service, tournaments),
        compositionCountsOf(this.supabase.service, tournaments),
        tournamentIds.length === 0 ? [] : readScoredLices(db, eventId),
      ]);

    return {
      ...(await this.loadPhaseRows(
        eventId,
        tournamentIds,
        phases.map((phase) => phase.id),
      )),
      liceIds,
      scoredLiceIds,
      tournaments: tournaments.map((tournament) => ({
        id: tournament.id,
        name: tournament.name,
        ruleset_code: tournament.ruleset_code,
        entrant_kind: tournament.entrant_kind,
        format_json: tournament.format_json,
      })),
      registrations,
      teams,
      teamRules,
      persons,
      phases,
    };
  }

  /**
   * What hangs off the phases. Nothing does on an event with none, and assignments can only point at
   * a pool or a match, so the whole batch is skipped rather than fired for answers that cannot matter.
   */
  private async loadPhaseRows(eventId: string, tournamentIds: string[], phaseIds: string[]) {
    const none = {
      pools: [],
      swissRounds: [],
      matches: [],
      refereeAssignments: [],
      pendingReviews: [],
    };
    if (phaseIds.length === 0) {
      return { ...none, poolPlaces: new Map<string, string[][]>(), pooledRegistrationIds: [] };
    }
    const db = this.supabase.service;
    const [pools, swissRounds, matches, duties, poolPlaces, pendingReviews] = await Promise.all([
      this.getPoolsForPhases(phaseIds),
      this.getSwissRoundsForPhases(phaseIds),
      this.getMatchScheduleRowsForPhases(phaseIds),
      this.getLiveRefereeAssignmentScopes(eventId),
      readPoolPlaces(db, eventId, tournamentIds),
      readPendingReviews(db, tournamentIds),
    ]);
    const poolIds = pools.map((pool) => pool.id);
    const pooledRegistrationIds = await readPooledRegistrations(db, poolIds);
    return {
      ...{ pools, swissRounds, matches, poolPlaces, pendingReviews, pooledRegistrationIds },
      refereeAssignments: duties,
    };
  }

  /**
   * The roster as the quality rules judge it.
   *
   * The rating is read from BOTH the local row and the linked global identity:
   * an importer writes `persons.hema_ratings_id`, a claimed profile carries
   * `global_persons.hema_ratings_id`, and reporting a rated fighter as unrated
   * because the id sits on the other row would be a false gap. The embed is
   * to-one (`persons.global_person_id` is a plain FK), so it comes back as an
   * object, not an array.
   */
  private async getRosterQualityRows(eventId: string): Promise<ReadinessRows['persons']> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, club_id, hema_ratings_id, global_person_id, global_persons(hema_ratings_id)')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of persons', error);
    return (data ?? []) as unknown as ReadinessRows['persons'];
  }

  /**
   * Distinct-people headcounts for an event, shared by the Command Center
   * dashboard and the organizer statistics page so both surfaces agree:
   * - uniqueFighters: distinct people with an active registration
   * - uniqueReferees: distinct qualified referees
   * The dashboard computes these inline from data it already loads; this
   * method is the standalone path for callers (e.g. EventStatsService) that
   * don't otherwise fetch registrations/persons/qualifications.
   */
  async getEventUniqueParticipantCounts(
    eventId: string,
  ): Promise<{ uniqueFighters: number; uniqueReferees: number }> {
    const tournamentIds = (await this.getEventTournaments(eventId)).map((t) => t.id);
    const [registrations, persons, qualifications] = await Promise.all([
      readRegistrationsOf(this.supabase.service, tournamentIds),
      this.getEventPersons(eventId),
      this.getRefereeQualificationPersons(eventId),
    ]);
    const globalByPersonId = new Map(persons.map((person) => [person.id, person.global_person_id]));
    return {
      uniqueFighters: countUniqueActiveFighters(registrations, globalByPersonId),
      uniqueReferees: countDistinctPersonIds(qualifications),
    };
  }

  /**
   * Phases for a set of tournaments. Used by the event dashboard to count
   * pools (via the pool phase) and surface elim bracket size + type (via
   * the elim phase's `config_json`).
   */
  private async getPhasesForTournaments(tournamentIds: string[]) {
    if (tournamentIds.length === 0) {
      return [] as Array<{
        id: string;
        tournament_id: string;
        type: string;
        config_json: Record<string, unknown> | null;
      }>;
    }
    const { data, error } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id, type, config_json')
      .in('tournament_id', tournamentIds);
    if (error) throw databaseFailed('the read of phases', error);
    return (data ?? []) as Array<{
      id: string;
      tournament_id: string;
      type: string;
      config_json: Record<string, unknown> | null;
    }>;
  }

  async listEventClubs(eventId: string, query: EventClubQueryDto, userId: string) {
    const event = (await this.getEventById(eventId)) as { organization_id: string };
    const role = await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');
    const contact = await mayReadContactFields(this.supabase, role, userId);

    const scope = query.scope ?? 'all';
    const eventPersons = await this.getEventPersons(eventId, contact);
    const personsByClub = new Map<string, typeof eventPersons>();
    for (const person of eventPersons) {
      if (!person.club_id) continue;
      const group = personsByClub.get(person.club_id) ?? [];
      group.push(person);
      personsByClub.set(person.club_id, group);
    }

    const clubs = await this.getClubsForEventScope(
      scope,
      query.q,
      Array.from(personsByClub.keys()),
    );

    // Fetch the GLOBAL members of every club we're about to return so the
    // UI can show "all the club's fighters" with an `inEvent` flag — letting
    // an organiser see at a glance which global members are not yet on the
    // event roster. Single batched query bounded by the club count.
    const clubIds = clubs.map((club) => (club as { id: string }).id);
    const globalsByClub = new Map<
      string,
      Array<{
        id: string;
        given_name: string;
        family_name: string;
        email: string | null;
      }>
    >();
    if (clubIds.length > 0) {
      // 1. Globals per club. `global_persons` has no `email` column (was
      //    renamed from `fighters` in migration 0023, never gained one) —
      //    we pick up `claimed_by_user_id` instead so we can resolve email
      //    from `persons` below.
      //    Live profiles only: an erased, merged or deleted one is nobody's member.
      const { data: globals, error: globalsErr } = await applyReachable(
        this.supabase.service
          .from('global_persons')
          .select('id, club_id, given_name, family_name, claimed_by_user_id')
          .in('club_id', clubIds),
      );
      if (globalsErr) throw databaseFailed('the read of global_persons', globalsErr);
      const rows = (globals ?? []) as Array<{
        id: string;
        club_id: string | null;
        given_name: string;
        family_name: string;
        claimed_by_user_id: string | null;
      }>;

      // 2. Resolve emails for claimed globals. Mirrors the resolveUsers
      //    pattern in review-queue.service.ts: persons.email + persons.
      //    claimed_by_user_id is the only SQL-accessible canonical email
      //    source (auth.users is GoTrue-only). First-found email wins per
      //    user (matches resolveUsers semantics — same cross-event trade-off).
      const claimedUserIds = Array.from(
        new Set(rows.map((g) => g.claimed_by_user_id).filter((id): id is string => !!id)),
      );
      const emailByUser = new Map<string, string>();
      if (contact && claimedUserIds.length > 0) {
        const { data: emailRows, error: emailErr } = await this.supabase.service
          .from('persons')
          .select('claimed_by_user_id, email')
          .in('claimed_by_user_id', claimedUserIds);
        if (emailErr) throw databaseFailed('the read of persons', emailErr);
        for (const row of (emailRows ?? []) as Array<{
          claimed_by_user_id: string | null;
          email: string | null;
        }>) {
          const uid = row.claimed_by_user_id;
          if (uid && row.email && !emailByUser.has(uid)) emailByUser.set(uid, row.email);
        }
      }

      // 3. Build per-club globals with email resolved per user.
      for (const g of rows) {
        if (!g.club_id) continue;
        const arr = globalsByClub.get(g.club_id) ?? [];
        arr.push({
          id: g.id,
          given_name: g.given_name,
          family_name: g.family_name,
          email: g.claimed_by_user_id ? (emailByUser.get(g.claimed_by_user_id) ?? null) : null,
        });
        globalsByClub.set(g.club_id, arr);
      }
    }

    // Index event_persons that have a global_person_id so we can quickly
    // mark the global rows as "in event".
    const eventGlobalIds = new Set<string>();
    for (const p of eventPersons) {
      if (p.global_person_id) eventGlobalIds.add(p.global_person_id);
    }

    return clubs.map((club) => {
      const eventFighters = personsByClub.get(club.id) ?? [];
      const globalFighters = globalsByClub.get(club.id) ?? [];

      // Start from the global members (canonical list).
      const seenGlobalIds = new Set<string>();
      const merged = globalFighters.map((g) => {
        seenGlobalIds.add(g.id);
        return {
          id: g.id,
          givenName: g.given_name,
          familyName: g.family_name,
          email: g.email ?? '',
          claimStatus: 'global',
          inEvent: eventGlobalIds.has(g.id),
        };
      });
      // Add any event-roster persons that don't link to a global row in
      // this same club (unclaimed guests, or stale links).
      for (const p of eventFighters) {
        if (p.global_person_id && seenGlobalIds.has(p.global_person_id)) continue;
        merged.push({
          id: p.id,
          givenName: p.given_name,
          familyName: p.family_name,
          email: contact ? (p.email ?? '') : '',
          claimStatus: p.claim_status,
          inEvent: true,
        });
      }

      return {
        ...club,
        eventFighterCount: eventFighters.length,
        fighters: merged,
      };
    });
  }

  async submitClubReviewRequest(eventId: string, dto: SubmitEventClubRequestDto, userId: string) {
    if (!this.clubs) throw new BadRequestException('Club service unavailable');
    const event = (await this.getEventById(eventId)) as {
      organization_id: string;
    };
    await this.orgs.assertOrgRole(event.organization_id, userId, 'admin');

    const club = (await this.clubs.createUnverified(dto)) as { id: string };
    const { data, error } = await this.supabase.service
      .from('club_review_requests')
      .insert({
        event_id: eventId,
        organization_id: event.organization_id,
        proposed_club_id: club.id,
        requester_user_id: userId,
        status: 'pending',
      })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of club_review_requests', error);
    return { request: data, club };
  }

  async deleteEvent(eventId: string, mode: string | undefined, userId: string) {
    if (mode !== 'hard') {
      throw new BadRequestException('Event deletion requires mode=hard');
    }

    const event = await this.getEventById(eventId);
    // Test and club events are both disposable: a test event is a throwaway dry
    // run, and a club event's results never fed rankings or career stats. Either
    // way tearing it down destroys nothing anyone else depends on, so the org
    // admin can hard-delete it directly — results and all, with no
    // archive/deletion-request detour.
    const directDelete = allowsDirectHardDelete(
      asEventKind((event as { event_kind?: string }).event_kind),
    );
    if (!directDelete && (event as { status: string }).status === 'archived') {
      throw new ForbiddenException(
        'Archived events require super-admin approval. Submit a deletion request.',
      );
    }

    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );

    if (!directDelete) {
      const { data: tournamentRows, error: tournamentsError } = await this.supabase.service
        .from('tournaments')
        .select('id')
        .eq('event_id', eventId);
      // A failed read is not "no Tournament": read as none, the guard below checked nothing.
      if (tournamentsError)
        throw new Error(
          `The Tournaments of Event ${eventId} were not read: ${tournamentsError.message}`,
        );
      await this.assertNoRecordedResults(
        ((tournamentRows ?? []) as Array<{ id: string }>).map((t) => t.id),
        'This event has recorded match results. Submit a deletion request instead of a hard delete.',
      );
    }

    // The cascade takes the Workshops' instructor lines; their photos go first, or nothing names them.
    await deleteInstructorPhotosOf(this.supabase.service, { eventId });
    // One delete: the cascade takes the Tournaments, bouts, registrations and referees, whatever
    // order its triggers fire in (0237).
    const { error } = await this.supabase.service.from('events').delete().eq('id', eventId);
    if (error) throw databaseFailed('the write of events', error);
    return { deleted: true, id: eventId };
  }

  /**
   * The Tournament page's reads answer a Tournament hidden from the caller exactly as an unknown
   * slug (rulings 81-83, 127a): not published, running or completed, and the caller neither a
   * member of the Event's club nor its active staff. An insider reads on.
   */
  private async pageTournament<Row extends { status: string }>(
    event: unknown,
    tournament: Row | null,
    tournamentSlug: string,
    reader: PublicReader,
  ): Promise<Row> {
    const unknown = tournamentNotFound(tournamentSlug);
    if (!tournament) throw unknown;
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const row = { tournamentStatus: tournament.status, event: event as CompetitionEvent };
    if (await hiddenFromReader(deps, row, reader)) throw unknown;
    return tournament;
  }

  async getPublicTournamentStandings(
    eventSlug: string,
    tournamentSlug: string,
    reader: PublicReader,
  ) {
    const event = await this.getEventBySlug(eventSlug, () => Promise.resolve(reader.userId));
    const eventId = (event as { id: string }).id;

    const { data: tournamentRow, error: tournamentError } = await this.supabase.service
      .from('tournaments')
      .select(
        'id, name, weapon, ruleset_code, ruleset_version, status, logo_url, color, scoring_config_json, entrant_kind',
      )
      .eq('event_id', eventId)
      .eq('slug', tournamentSlug)
      .maybeSingle();
    if (tournamentError) throw new Error(`tournament read failed: ${tournamentError.message}`);
    const tournament = await this.pageTournament(event, tournamentRow, tournamentSlug, reader);

    const rulesetLabel = await resolveRulesetLabel(
      this.supabase,
      this.registry,
      tournament['ruleset_code'] as string,
      (tournament['ruleset_version'] as string | null) ?? '1',
    );

    // Tournament status is the canonical public gate. When the
    // tournament hasn't been published yet, the public page shows
    // nothing structural even if phases happen to exist. Once
    // published / running / completed, every phase is visible —
    // operators don't actually stage pool→bracket reveals per phase,
    // so layering phase-visibility on top was a UX trap (operator
    // publishes the tournament, public sees nothing, no clue why).
    const tournamentStatus = (tournament as { status: string }).status;
    const publicTournamentStatuses = ['published', 'running', 'completed'];
    const tournamentId = (tournament as { id: string }).id;
    const deps = { supabase: this.supabase, registry: this.registry, logger: this.logger };
    const rulesetRepins = await loadRulesetRepins(deps, tournamentId);
    const tournamentHeader: Record<string, unknown> = {
      id: tournament['id'],
      // Public disclosure of every audited rules change, newest first (none:
      // an empty list). Never silent — see the re-pin ceremony.
      rulesetRepins,
      name: tournament['name'],
      weapon: tournament['weapon'],
      // Fighters or teams: what the public pages name the entrants, even in a Pool that seats
      // nobody yet. Read, never guessed from the seats; a read without the column throws.
      entrantKind: storedKind(tournament['entrant_kind']),
      // The organiser's configured fighter-side colours, so the public bracket
      // paints the same corners the pad and the projector do.
      sideColors: sideColorsFromScoringConfig(tournament['scoring_config_json']),
      rulesetCode: tournament['ruleset_code'],
      rulesetLabel,
      status: tournament['status'],
      logoUrl: (tournament['logo_url'] as string | null) ?? null,
      // Optional brand color token (e.g. 'red', 'blue'). The public
      // page threads this through tab underlines, card outlines, and
      // section titles via @myclash/ui's color-token helpers.
      color: (tournament['color'] as string | null) ?? null,
      // Aggregate counts surfaced for the redesigned public cards.
      // Zero defaults so the early-return path (draft/archived) is
      // shape-compatible with the published path.
      participantCount: 0,
      waitlistCount: 0,
      refereeCount: 0,
      poolCount: 0,
      completedMatchCount: 0,
    };
    if (!publicTournamentStatuses.includes(tournamentStatus)) {
      return {
        tournament: tournamentHeader,
        pools: [],
        bracketSlots: [],
        bracketSize: 0,
        seatedEntrantIds: [],
        bracketRounds: 0,
        ...noSwissPhase(),
      };
    }

    const { data: phases, error: phasesError } = await this.supabase.service
      .from('phases')
      .select('id, type, config_json')
      .eq('tournament_id', tournamentId);
    if (phasesError) throw databaseFailed('the read of phases', phasesError);

    const phaseRows = (phases ?? []) as Array<Record<string, unknown>>;
    const phaseIds = phaseRows
      .map((p) => p['id'])
      .filter((id): id is string => typeof id === 'string');

    // Aggregate counts for the public tournament card. Each query is
    // cheap (single COUNT) and uses Supabase's { count: 'exact', head:
    // true } pattern to avoid pulling rows.
    const participantsAgg = await this.supabase.service
      .from('registrations')
      .select('id', { count: 'exact', head: true })
      .eq('tournament_id', tournamentId)
      .in('status', ['registered', 'checked_in']);
    if (participantsAgg.error)
      throw databaseFailed('the count of registrations', participantsAgg.error);
    tournamentHeader['participantCount'] = participantsAgg.count ?? 0;

    const waitlistAgg = await this.supabase.service
      .from('registrations')
      .select('id', { count: 'exact', head: true })
      .eq('tournament_id', tournamentId)
      .eq('status', 'waitlist');
    if (waitlistAgg.error) throw databaseFailed('the count of registrations', waitlistAgg.error);
    tournamentHeader['waitlistCount'] = waitlistAgg.count ?? 0;

    if (phaseIds.length > 0) {
      const completedAgg = await this.supabase.service
        .from('matches')
        .select('id', { count: 'exact', head: true })
        .in('phase_id', phaseIds)
        .eq('status', 'completed');
      if (completedAgg.error) throw databaseFailed('the count of matches', completedAgg.error);
      tournamentHeader['completedMatchCount'] = completedAgg.count ?? 0;
    }

    const bracketPhase = phaseRows.find(
      (phase) => phase['type'] === 'single_elim' || phase['type'] === 'double_elim',
    );
    const swiss = await this.resolveSwissSummary(phaseRows);

    // Every pool round, each Pool with its round: the first Pool phase found is not "the" one.
    const pools = await this.getPublishedPools(
      await poolPhasesOf(this.supabase.service, tournamentId),
      eventId,
    );
    const bracket =
      bracketPhase && typeof bracketPhase['id'] === 'string'
        ? await this.getPublishedBracket(bracketPhase, eventId)
        : {
            bracketSlots: [],
            bracketSize: 0,
            seatedEntrantIds: [],
            bracketRounds: 0,
            // A Swiss phase has no bracket, so it must NOT wear the single-elim
            // default: `computeFinalRanking` reads this to choose its ordering,
            // and 'single_elim' here would rank a Swiss field off an empty slot
            // tree and return nothing at all.
            phaseType: (swiss.swissPhaseId ? 'swiss' : 'single_elim') as
              'single_elim' | 'double_elim' | 'swiss',
            wbRounds: null,
            lbRounds: null,
            secondChanceTarget: 'gold' as const,
            bronzeMatch: null,
            repechageEntryRound: null,
          };

    tournamentHeader['poolCount'] = pools.length;
    tournamentHeader['refereeCount'] = pools.reduce(
      (acc, p) => acc + ((p as { referees?: unknown[] }).referees?.length ?? 0),
      0,
    );

    return {
      tournament: tournamentHeader,
      pools,
      ...bracket,
      ...swiss,
    };
  }

  /**
   * What the public page needs to know about a Swiss phase without loading it.
   *
   * The rounds themselves come from `GET /tournaments/:id/swiss`, which the tab
   * fetches live. These four fields are what the SERVER render needs: whether
   * to show the tab at all, whether the Standings tab is reachable (it used to
   * be gated on `pools.length > 0`, which hid it for a Swiss-only tournament),
   * and whether the podium has resolved.
   */
  private async resolveSwissSummary(phaseRows: Array<Record<string, unknown>>) {
    const swissPhase = phaseRows.find((phase) => phase['type'] === 'swiss');
    const phaseId = typeof swissPhase?.['id'] === 'string' ? swissPhase['id'] : null;
    if (!phaseId) return noSwissPhase();

    const config = parseSwissConfig(swissPhase?.['config_json']);
    const { data: rounds, error: roundsError } = await this.supabase.service
      .from('swiss_rounds')
      .select('id, status')
      .eq('phase_id', phaseId);
    if (roundsError) throw databaseFailed('the read of swiss_rounds', roundsError);
    const roundRows = (rounds ?? []) as Array<{ status: string }>;

    return {
      swissPhaseId: phaseId,
      swissRoundCount: config?.roundCount ?? roundRows.length,
      swissRoundsCompleted: roundRows.filter((round) => round.status === 'completed').length,
      swissFinalized: Boolean(config?.finalized),
    };
  }

  /**
   * Public pools-with-matches projection for the spectator page. One
   * entry per pool with the read-only match list (no admin pickers,
   * no referee chips — referees still surface on the Pool List card
   * footer). A Tournament hidden from the caller is a 404, like the
   * standings endpoint above; an insider's draft answers empty pools.
   *
   * Match projection mirrors what the admin's MatchesTab shows minus
   * the per-match referee column: round code, fighter names + club
   * abbreviations, score, status, lice name + color.
   */
  async getPublicTournamentPoolsWithMatches(
    eventSlug: string,
    tournamentSlug: string,
    reader: PublicReader,
  ) {
    const event = await this.getEventBySlug(eventSlug, () => Promise.resolve(reader.userId));
    const eventId = (event as { id: string }).id;
    // Event IANA timezone — the client renders each pool's scheduled date/time
    // in it (defaults to Europe/Paris when unset).
    const timezone = (event as { timezone?: string | null }).timezone ?? 'Europe/Paris';

    const { data: tournamentRow, error: tournamentError } = await this.supabase.service
      .from('tournaments')
      .select('id, name, weapon, status, scoring_config_json')
      .eq('event_id', eventId)
      .eq('slug', tournamentSlug)
      .maybeSingle();
    if (tournamentError) throw new Error(`tournament read failed: ${tournamentError.message}`);
    const tournament = await this.pageTournament(event, tournamentRow, tournamentSlug, reader);
    // Configured fighter-side colour tokens (default red/blue). The client
    // resolves these to hex via `sideStyle` for the matches-table accent bar,
    // matching the admin Pools → Matches view.
    const sideColors = sideColorsFromScoringConfig(
      (tournament as { scoring_config_json?: unknown }).scoring_config_json,
    );
    const tournamentStatus = (tournament as { status: string }).status;
    if (!['published', 'running', 'completed'].includes(tournamentStatus)) {
      return { tournamentId: (tournament as { id: string }).id, sideColors, timezone, pools: [] };
    }
    const tournamentId = (tournament as { id: string }).id;
    const { name: tournamentName, weapon } = tournament as { name: string; weapon: string | null };

    // 1. The Pool phases: every pool round (0313).
    const phases = await poolPhasesOf(this.supabase.service, tournamentId);
    if (phases.length === 0) return { tournamentId, sideColors, timezone, pools: [] };
    const roundOfPhase = new Map(phases.map((phase) => [phase.id, phase.round]));

    // 2. Pools (id + name + sort_order so we can compute the canonical
    //    pool number `P{sort_order + 1}` for the round code).
    const { data: poolsData, error: poolsDataError } = await this.supabase.service
      .from('pools')
      .select('id, name, tier, sort_order, phase_id')
      .in('phase_id', [...roundOfPhase.keys()])
      .order('sort_order', { ascending: true });
    if (poolsDataError) throw databaseFailed('the read of pools', poolsDataError);
    const pools = (poolsData ?? []) as Array<{
      id: string;
      name: string;
      tier: PoolTier | null;
      sort_order: number | null;
      phase_id: string;
    }>;
    if (pools.length === 0) return { tournamentId, sideColors, timezone, pools: [] };

    const poolIds = pools.map((p) => p.id);

    // 3. Matches for these pools. Nested joins read both kinds of side:
    //    a Fighter via registrations → persons → clubs, a team via teams
    //    (name, colour, logo); and the lice row for color + name.
    //    Status / scores come straight off the matches table.
    const { data: matchesData, error: matchesError } = await this.supabase.service
      .from('matches')
      .select(
        'id, status, scheduled_at, match_number_label, red_score, blue_score, winner_registration_id, winner_team_id, pool_id, lice_id, ' +
          // Each bout's board (slice 6, call 36): its round wins, its copy, its phase.
          `${LIST_BOARD_ROUNDS}, ${LIST_BOARD_RULES}, phases(type), ` +
          'red:registrations!matches_red_registration_id_fkey(id, persons(given_name, family_name, clubs(name, abbreviation))), ' +
          'blue:registrations!matches_blue_registration_id_fkey(id, persons(given_name, family_name, clubs(name, abbreviation))), ' +
          `${TEAM_SIDE_EMBEDS}, ` +
          'lices(id, name, color_hex)',
      )
      .in('pool_id', poolIds)
      .order('pool_id', { ascending: true })
      .order('match_number_label', { ascending: true });
    if (matchesError) throw databaseFailed('the read of matches', matchesError);

    type LiceRel = { id: string; name: string | null; color_hex: string | null } | null;
    const matchRows = (matchesData ?? []) as unknown as Array<
      PublicPoolBoutRow & {
        id: string;
        status: string | null;
        scheduled_at: string | null;
        match_number_label: string | null;
        red_score: number | null;
        blue_score: number | null;
        pool_id: string | null;
        lice_id: string | null;
        lices: LiceRel;
      }
    >;

    // 4. Group matches by pool + project. Round code uses the same
    //    helper the admin matches list uses, so the public + admin
    //    surfaces ship matching identifiers.
    const matchesByPool = new Map<string, typeof matchRows>();
    for (const m of matchRows) {
      if (!m.pool_id) continue;
      const list = matchesByPool.get(m.pool_id) ?? [];
      list.push(m);
      matchesByPool.set(m.pool_id, list);
    }

    return {
      tournamentId,
      sideColors,
      timezone,
      pools: pools.map((pool) => {
        const poolNumber = typeof pool.sort_order === 'number' ? pool.sort_order + 1 : null;
        const rows = matchesByPool.get(pool.id) ?? [];
        return {
          poolId: pool.id,
          poolName: pool.name,
          round: roundOfPhase.get(pool.phase_id) ?? 1,
          // Its level in a round with levels (S2 part 3), null in any other.
          tier: pool.tier ?? null,
          matches: rows.map((m) => ({
            matchId: m.id,
            roundCode: buildRoundCode({
              weapon,
              tournamentName,
              poolNumber,
              bracketRound: null,
              bracketSize: null,
              matchNumberLabel: m.match_number_label,
              roundNumber: null,
            }),
            status: m.status ?? 'scheduled',
            scheduledAt: m.scheduled_at,
            ...publicPoolBoutSides(m),
            redScore: m.red_score,
            blueScore: m.blue_score,
            ...listBoardOf(m),
            liceName: m.lices?.name ?? null,
            liceColorHex: m.lices?.color_hex ?? null,
          })),
        };
      }),
    };
  }

  // ── Tournaments ───────────────────────────────────────────────────────────────

  /**
   * The Event's Tournaments the caller may see, in list order. An unknown Event lists nothing,
   * as it always did; a hidden one is 404; a draft Tournament is left out for anyone but an
   * insider (ruling 127a).
   */
  private async readListedTournaments(
    eventId: string,
    reader: PublicReader,
  ): Promise<Array<Record<string, unknown>>> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    // Ruling 81's bar, as the theme and venues reads: a club member or the Event's active staff.
    const event = await readableEvent(deps, eventId, reader);
    if (!event) return [];
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('*')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (error) throw new Error(`tournaments read failed: ${error.message}`);
    return visibleTournaments(
      deps,
      event,
      (data ?? []) as Array<Record<string, unknown> & { status: string }>,
      reader,
    );
  }

  /**
   * The Tournaments whose entrants the public roster lists: a draft one is left out, with whoever
   * is entered only there, for anyone but an insider (ruling 127a).
   */
  private async readRosterTournaments(event: CompetitionEvent, reader: PublicReader) {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, slug, name, color, weapon, status, entrant_kind')
      .eq('event_id', event.id);
    if (error) throw new Error(`tournaments read failed: ${error.message}`);
    const rows = (data ?? []) as Array<{
      id: string;
      slug: string;
      name: string;
      color: string | null;
      weapon: string | null;
      status: string;
      entrant_kind: string | null;
    }>;
    return visibleTournaments({ supabase: this.supabase, orgs: this.orgs }, event, rows, reader);
  }

  /**
   * `@Public()`: the public Event home's Tournament cards, and one of the places the
   * `/tournaments/:id/*` reads (stats, pool standings, Swiss) get their ids from. Those
   * routes gate a hidden Tournament themselves (`canReadTournament`); this list leaves one out.
   */
  async listTournaments(eventId: string, reader: PublicReader) {
    const tournaments = await this.readListedTournaments(eventId, reader);
    if (tournaments.length === 0) return [];

    // Decorate each row with aggregates the public event home renders
    // on its tournament cards: `registered`, `waitlistCount`,
    // `poolCount`, `bracketSize`, `completedMatchCount`. Each lookup
    // is a single grouped query across all tournaments — O(1)
    // round-trips regardless of how many tournaments the event has.
    const tournamentIds = tournaments
      .map((t) => (t['id'] as string | undefined) ?? null)
      .filter((id): id is string => Boolean(id));

    // Registered + checked_in (mirrors registrations.service.assertCapacity).
    const { data: regRows, error: regRowsError } = await this.supabase.service
      .from('registrations')
      .select('tournament_id, status')
      .in('tournament_id', tournamentIds)
      .in('status', ['registered', 'checked_in']);
    if (regRowsError) throw databaseFailed('the read of registrations', regRowsError);

    const registered = new Map<string, number>();
    for (const row of (regRows ?? []) as Array<{ tournament_id: string }>) {
      registered.set(row.tournament_id, (registered.get(row.tournament_id) ?? 0) + 1);
    }

    // Waitlist (status='waitlist'; see migration 0078 + the registrations
    // schema gate).
    const { data: waitlistRows, error: waitlistRowsError } = await this.supabase.service
      .from('registrations')
      .select('tournament_id')
      .in('tournament_id', tournamentIds)
      .eq('status', 'waitlist');
    if (waitlistRowsError) throw databaseFailed('the read of registrations', waitlistRowsError);

    const waitlistCounts = new Map<string, number>();
    for (const row of (waitlistRows ?? []) as Array<{ tournament_id: string }>) {
      waitlistCounts.set(row.tournament_id, (waitlistCounts.get(row.tournament_id) ?? 0) + 1);
    }

    // A team Tournament's entrants are its teams still in (`teamCount`, on its row only; ruling
    // 1347); no read when the Event has none, so an individual row is what it always was.
    const teamCounts = new Map<string, number>();
    const listed = tournaments.map((t) => ({
      id: t['id'] as string,
      entrant_kind: t['entrant_kind'] as EntrantKind,
    }));
    for (const row of await readTeamsOf(this.supabase.service, listed)) {
      teamCounts.set(row.tournament_id, (teamCounts.get(row.tournament_id) ?? 0) + 1);
    }

    // Phases (drives poolCount + bracketSize via config_json.bracketSize).
    const { data: phaseRows, error: phaseRowsError } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id, type, config_json')
      .in('tournament_id', tournamentIds);
    if (phaseRowsError) throw databaseFailed('the read of phases', phaseRowsError);

    const phasesByTournament = new Map<string, Array<Record<string, unknown>>>();
    const phaseIdToTournament = new Map<string, string>();
    // Pool vs bracket phase → tournament, so each match can be bucketed into a
    // pool-fight or a bracket/finals-fight ratio. Bracket = every non-pool phase.
    const poolPhaseIdToTournament = new Map<string, string>();
    const bracketPhaseIdToTournament = new Map<string, string>();
    for (const row of (phaseRows ?? []) as Array<Record<string, unknown>>) {
      const tournamentId = row['tournament_id'] as string;
      const phaseId = row['id'] as string;
      const list = phasesByTournament.get(tournamentId) ?? [];
      list.push(row);
      phasesByTournament.set(tournamentId, list);
      phaseIdToTournament.set(phaseId, tournamentId);
      if (row['type'] === 'pool') poolPhaseIdToTournament.set(phaseId, tournamentId);
      else bracketPhaseIdToTournament.set(phaseId, tournamentId);
    }

    // Pools (grouped by phase_id, summed per tournament). Also keeps a
    // pool→tournament map for the referee-count lookup below.
    const allPhaseIds = Array.from(phaseIdToTournament.keys());
    const poolCounts = new Map<string, number>();
    const poolIdToTournament = new Map<string, string>();
    if (allPhaseIds.length > 0) {
      const { data: poolRows, error: poolRowsError } = await this.supabase.service
        .from('pools')
        .select('id, phase_id')
        .in('phase_id', allPhaseIds);
      if (poolRowsError) throw databaseFailed('the read of pools', poolRowsError);
      for (const row of (poolRows ?? []) as Array<{ id: string; phase_id: string }>) {
        const tournamentId = phaseIdToTournament.get(row.phase_id);
        if (!tournamentId) continue;
        poolCounts.set(tournamentId, (poolCounts.get(tournamentId) ?? 0) + 1);
        poolIdToTournament.set(row.id, tournamentId);
      }
    }

    // Matches across all phases → bucket into pool vs bracket fight ratios
    // (total + completed) per tournament.
    const poolFightsTotal = new Map<string, number>();
    const poolFightsCompleted = new Map<string, number>();
    const bracketFightsTotal = new Map<string, number>();
    const bracketFightsCompleted = new Map<string, number>();
    // Earliest start and planned end per tournament → drives the schedule
    // window on the public event-home "Schedule" agenda. The end is when the
    // last placed bout is planned to finish, each at its planned length
    // (ADR-017, ADR-018); it was the latest START, so the agenda closed a
    // Tournament as its last bout began.
    const scheduledStartByTournament = new Map<string, string>();
    const placedBoutsByTournament = new Map<
      string,
      Array<{ scheduledAt: string; durationMinutes: number }>
    >();
    if (allPhaseIds.length > 0) {
      const { data: matchRows, error: matchRowsError } = await this.supabase.service
        .from('matches')
        .select('id, phase_id, planned_duration_override_minutes, status, scheduled_at')
        .in('phase_id', allPhaseIds);
      if (matchRowsError) throw databaseFailed('the read of matches', matchRowsError);
      const rows = (matchRows ?? []) as Array<{
        id: string;
        phase_id: string;
        planned_duration_override_minutes: number | null;
        status: string | null;
        scheduled_at: string | null;
      }>;
      // One resolution for the whole list, placed bouts only: an unplaced one
      // has no window to end. The list feeds the public event home and most
      // organiser pages, and only the agenda's end time needs a length. So when
      // the lengths cannot be read the list still ships, every end unknown
      // (null, never a guessed length), and the reason is logged.
      const lengths = await resolveMatchLengths(
        this.supabase.service,
        eventId,
        rows
          .filter((row) => row.scheduled_at)
          .map((row) => ({
            id: row.id,
            phaseId: row.phase_id,
            plannedDurationOverrideMinutes: row.planned_duration_override_minutes,
          })),
      ).catch((err: unknown) => {
        this.logger.warn(
          `Planned lengths unreadable for event ${eventId}; every Tournament end is unknown: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
        return null;
      });
      for (const row of rows) {
        const poolTournamentId = poolPhaseIdToTournament.get(row.phase_id);
        const done = row.status === 'completed';
        const matchTournamentId = phaseIdToTournament.get(row.phase_id);
        if (matchTournamentId && row.scheduled_at) {
          const curStart = scheduledStartByTournament.get(matchTournamentId);
          if (!curStart || row.scheduled_at < curStart) {
            scheduledStartByTournament.set(matchTournamentId, row.scheduled_at);
          }
          if (lengths) {
            const placed = placedBoutsByTournament.get(matchTournamentId) ?? [];
            placed.push({
              scheduledAt: row.scheduled_at,
              durationMinutes: plannedLengthOf(lengths, row.id),
            });
            placedBoutsByTournament.set(matchTournamentId, placed);
          }
        }
        if (poolTournamentId) {
          poolFightsTotal.set(poolTournamentId, (poolFightsTotal.get(poolTournamentId) ?? 0) + 1);
          if (done) {
            poolFightsCompleted.set(
              poolTournamentId,
              (poolFightsCompleted.get(poolTournamentId) ?? 0) + 1,
            );
          }
          continue;
        }
        const bracketTournamentId = bracketPhaseIdToTournament.get(row.phase_id);
        if (bracketTournamentId) {
          bracketFightsTotal.set(
            bracketTournamentId,
            (bracketFightsTotal.get(bracketTournamentId) ?? 0) + 1,
          );
          if (done) {
            bracketFightsCompleted.set(
              bracketTournamentId,
              (bracketFightsCompleted.get(bracketTournamentId) ?? 0) + 1,
            );
          }
        }
      }
    }

    // Distinct referees per tournament: the people the public Pools page shows.
    const refereeSets = new Map<string, Set<string>>();
    const poolCrews = await publishedPoolCrews(this.supabase.service, eventId, [
      ...poolIdToTournament.keys(),
    ]);
    for (const [poolId, crew] of poolCrews) {
      const tournamentId = poolIdToTournament.get(poolId)!;
      const set = refereeSets.get(tournamentId) ?? new Set<string>();
      for (const { person_id: personId } of crew) if (personId) set.add(personId);
      refereeSets.set(tournamentId, set);
    }

    // Per-phase venue assignment (pools / swiss / bracket) → drives the
    // tournament-list "Venue(s)" column. One grouped query across all
    // tournaments.
    const { data: phaseVenueRows, error: phaseVenueError } = await this.supabase.service
      .from('tournament_phase_venues')
      .select(`tournament_id, ${PHASE_VENUE_COLUMNS}`)
      .in('tournament_id', tournamentIds);
    if (phaseVenueError)
      throw databaseFailed('the read of tournament_phase_venues', phaseVenueError);
    const venueRowsByTournament = new Map<string, PhaseVenueRow[]>();
    for (const row of (phaseVenueRows ?? []) as unknown as Array<
      PhaseVenueRow & { tournament_id: string }
    >) {
      const rows = venueRowsByTournament.get(row.tournament_id) ?? [];
      rows.push(row);
      venueRowsByTournament.set(row.tournament_id, rows);
    }

    return tournaments.map((t) => {
      const id = (t['id'] as string) ?? '';
      const phases = phasesByTournament.get(id) ?? [];
      const bracketPhase = phases.find(
        (p) => p['type'] === 'single_elim' || p['type'] === 'double_elim',
      );
      const bracketSizeRaw = ((bracketPhase?.['config_json'] as
        Record<string, unknown> | undefined) ?? {})['bracketSize'];
      const bracketSize = typeof bracketSizeRaw === 'number' ? bracketSizeRaw : 0;
      return {
        ...t,
        registered: registered.get(id) ?? 0,
        ...(t['entrant_kind'] === 'team' ? { teamCount: teamCounts.get(id) ?? 0 } : {}),
        waitlistCount: waitlistCounts.get(id) ?? 0,
        poolCount: poolCounts.get(id) ?? 0,
        bracketSize,
        poolFightsTotal: poolFightsTotal.get(id) ?? 0,
        poolFightsCompleted: poolFightsCompleted.get(id) ?? 0,
        bracketFightsTotal: bracketFightsTotal.get(id) ?? 0,
        bracketFightsCompleted: bracketFightsCompleted.get(id) ?? 0,
        refereeCount: refereeSets.get(id)?.size ?? 0,
        scheduledStart: scheduledStartByTournament.get(id) ?? null,
        scheduledEnd: plannedEndIso(placedBoutsByTournament.get(id) ?? []),
        phaseVenues: phaseVenuesOf(venueRowsByTournament.get(id) ?? []),
      };
    });
  }

  /**
   * Slice 3a of the public microsite overhaul: every person registered
   * to a tournament on this event, grouped into one row per person
   * with the tournaments they're entered in. Public — no auth.
   *
   * Includes active registrations (`registered`, `checked_in`) AND
   * waitlist entries. Each tournament entry carries a
   * `registrationState` of `'active'` or `'waitlist'`; waitlist
   * entries also carry `waitlistPosition` so consumers can render the
   * ordered waitlist queue.
   *
   * Excludes withdrawn / disqualified registrations, and the members of an out team (ruling 1367).
   * A team member is listed too, with an `active` entry naming her team (ruling 1246,
   * `participant-team-seats.ts`).
   */
  async listPublicParticipants(
    slugOrId: string,
    reader: PublicReader,
    opts?: { includeStaff?: boolean },
  ): Promise<ParticipantRow[]> {
    const event = await this.getEventBySlug(slugOrId, () => Promise.resolve(reader.userId));
    const eventId = (event as { id: string }).id;
    // Staff (referees/instructors) who don't compete are only appended when the
    // caller opts in — the roster is otherwise entrants only (Registrations and
    // team seats) so the event home counts and per-tournament lists stay untouched.
    const includeStaff = opts?.includeStaff ?? false;

    const tournaments = await this.readRosterTournaments(event as CompetitionEvent, reader);
    if (tournaments.length === 0 && !includeStaff) return [];
    const tournamentById = new Map(tournaments.map((t) => [t.id, t]));

    let registrations: Array<{
      tournament_id: string;
      person_id: string;
      status: string;
      waitlist_position: number | null;
    }> = [];
    if (tournaments.length > 0) {
      const { data: regRows, error: regErr } = await this.supabase.service
        .from('registrations')
        .select('tournament_id, person_id, status, waitlist_position')
        .in(
          'tournament_id',
          tournaments.map((t) => t.id),
        )
        .in('status', ['registered', 'checked_in', 'waitlist']);
      if (regErr) throw databaseFailed('the read of registrations', regErr);
      registrations = (regRows ?? []) as Array<{
        tournament_id: string;
        person_id: string;
        status: string;
        waitlist_position: number | null;
      }>;
    }
    // A team member is held by no Registration (ruling 1246): her seat lists her.
    const seats = await readTeamSeats(this.supabase.service, tournaments);
    if (registrations.length === 0 && seats.length === 0 && !includeStaff) return [];

    const personIds = Array.from(
      new Set([...registrations.map((r) => r.person_id), ...seats.map((s) => s.personId)]),
    );
    let persons: Array<
      RatedPerson & {
        id: string;
        given_name: string;
        family_name: string;
        club_id: string | null;
        global_person_id: string | null;
      }
    > = [];
    if (personIds.length > 0) {
      const { data: personRows, error: personErr } = await this.supabase.service
        .from('persons')
        // The rating id is the roster row's, else the profile's (ruling 42).
        .select(
          'id, given_name, family_name, club_id, hema_ratings_id, global_person_id, global_persons(hema_ratings_id)',
        )
        .in('id', personIds);
      if (personErr) throw databaseFailed('the read of persons', personErr);
      persons = (personRows ?? []) as typeof persons;
    }
    const personById = new Map(persons.map((p) => [p.id, p]));

    const clubIds = Array.from(
      new Set(persons.map((p) => p.club_id).filter((id): id is string => !!id)),
    );
    const clubById = new Map<string, { name: string; abbreviation: string | null }>();
    if (clubIds.length > 0) {
      const { data: clubRows, error: clubErr } = await this.supabase.service
        .from('clubs')
        .select('id, name, abbreviation')
        .in('id', clubIds);
      if (clubErr) throw databaseFailed('the read of clubs', clubErr);
      for (const c of (clubRows ?? []) as Array<{
        id: string;
        name: string;
        abbreviation: string | null;
      }>) {
        clubById.set(c.id, { name: c.name, abbreviation: c.abbreviation });
      }
    }

    // Referee roster for the event (global-person-keyed). A participant whose
    // global_person_id is in this set is also a referee for the event.
    const refereeGlobalIds = new Set<string>();
    {
      const { data: refRows, error: refRowsError } = await this.supabase.service
        .from('event_referees')
        .select('person_id')
        .eq('event_id', eventId);
      if (refRowsError) throw databaseFailed('the read of event_referees', refRowsError);
      for (const r of (refRows ?? []) as Array<{ person_id: string | null }>) {
        if (r.person_id) refereeGlobalIds.add(r.person_id);
      }
    }

    // Instructor roster for the event (global-person-keyed), mirrors event_referees.
    const instructorGlobalIds = new Set<string>();
    {
      const { data: instRows, error: instRowsError } = await this.supabase.service
        .from('event_instructors')
        .select('person_id')
        .eq('event_id', eventId);
      if (instRowsError) throw databaseFailed('the read of event_instructors', instRowsError);
      for (const i of (instRows ?? []) as Array<{ person_id: string | null }>) {
        if (i.person_id) instructorGlobalIds.add(i.person_id);
      }
    }

    // HEMA rating per tournament weapon: by the linked id, or by a unique name match for a
    // person with no id. One call for all the weapons. No-ops gracefully when
    // HemaRatingsService isn't provided.
    const displayNameById = new Map(
      persons.map((p) => [p.id, `${p.given_name} ${p.family_name}`.trim()]),
    );
    const ratingsByWeapon = await this.hemaRatings?.resolveWeaponRatings(
      Array.from(
        new Set(persons.map((p) => eventHemaRatingsId(p)).filter((id): id is string => !!id)),
      ),
      persons.filter((p) => !eventHemaRatingsId(p)).map((p) => displayNameById.get(p.id) ?? ''),
      Array.from(new Set(tournaments.map((t) => t.weapon).filter((w): w is string => !!w))),
      { bestEffort: true },
    );
    const ratingFor = (
      person: RatedPerson & { id: string },
      weapon: string | null,
    ): WeaponRating | null => {
      if (!weapon) return null;
      const maps = ratingsByWeapon?.get(weapon);
      if (!maps) return null;
      const hemaRatingsId = eventHemaRatingsId(person);
      // Once linked, never by name: that rating may be another person's (ruling 1509).
      if (hemaRatingsId) return maps.byId.get(hemaRatingsId) ?? null;
      const name = displayNameById.get(person.id);
      if (!name) return null;
      return maps.byName.get(normalizePersonName(name)) ?? null;
    };

    // One row per Person, entrant or team member alike.
    const byPerson = new Map<string, ParticipantRow>();
    const rowOf = (person: (typeof persons)[number]): ParticipantRow => {
      let row = byPerson.get(person.id);
      if (!row) {
        const club = person.club_id ? (clubById.get(person.club_id) ?? null) : null;
        row = {
          personId: person.id,
          globalPersonId: person.global_person_id ?? person.id,
          // Blank when nobody typed a name: the page words it (`nameOrUnknown`), never the id.
          displayName: `${person.given_name} ${person.family_name}`.trim(),
          clubName: club?.name ?? null,
          clubAbbrev: club?.abbreviation ?? null,
          isReferee: person.global_person_id
            ? refereeGlobalIds.has(person.global_person_id)
            : false,
          isInstructor: person.global_person_id
            ? instructorGlobalIds.has(person.global_person_id)
            : false,
          tournaments: [],
        };
        byPerson.set(person.id, row);
      }
      return row;
    };
    for (const reg of registrations) {
      const person = personById.get(reg.person_id);
      const tournament = tournamentById.get(reg.tournament_id);
      if (!person || !tournament) continue;
      rowOf(person).tournaments.push({
        id: tournament.id,
        slug: tournament.slug,
        name: tournament.name,
        color: tournament.color,
        registrationState: reg.status === 'waitlist' ? 'waitlist' : 'active',
        waitlistPosition: reg.waitlist_position,
        hemaRating: ratingFor(person, tournament.weapon),
        team: null,
      });
    }
    // Before the staff append: a referee who fights only in a team stays one row.
    addTeamSeats(seats, { personById, tournamentById, rowOf, ratingFor });

    // Append referees/instructors who aren't registered in any tournament.
    // Their canonical identity is global_persons.id; resolve display via an
    // event persons row (gives a profile link) when one exists, else fall back
    // to global_persons (personId stays null → the roster renders them unlinked).
    if (includeStaff) {
      const covered = new Set<string>();
      for (const row of byPerson.values()) covered.add(row.globalPersonId);
      const missing = Array.from(
        new Set<string>([...refereeGlobalIds, ...instructorGlobalIds]),
      ).filter((id) => !covered.has(id));

      if (missing.length > 0) {
        const staffRows: Array<{
          personId: string | null;
          globalPersonId: string;
          displayName: string;
          clubId: string | null;
        }> = [];
        const extraClubIds = new Set<string>();
        const resolvedGlobalIds = new Set<string>();

        // Pass 1 — event-scoped persons rows linked by global_person_id.
        const { data: staffPersonRows, error: staffPersonRowsError } = await this.supabase.service
          .from('persons')
          .select('id, given_name, family_name, club_id, global_person_id')
          .eq('event_id', eventId)
          .in('global_person_id', missing);
        if (staffPersonRowsError) throw databaseFailed('the read of persons', staffPersonRowsError);
        for (const sp of (staffPersonRows ?? []) as Array<{
          id: string;
          given_name: string;
          family_name: string;
          club_id: string | null;
          global_person_id: string | null;
        }>) {
          if (!sp.global_person_id || resolvedGlobalIds.has(sp.global_person_id)) continue;
          resolvedGlobalIds.add(sp.global_person_id);
          if (sp.club_id) extraClubIds.add(sp.club_id);
          staffRows.push({
            personId: sp.id,
            globalPersonId: sp.global_person_id,
            displayName: `${sp.given_name} ${sp.family_name}`.trim(),
            clubId: sp.club_id,
          });
        }

        // Pass 2 — global_persons fallback for staff with no event persons row.
        const stillMissing = missing.filter((id) => !resolvedGlobalIds.has(id));
        if (stillMissing.length > 0) {
          const { data: gpRows, error: gpRowsError } = await this.supabase.service
            .from('global_persons')
            .select('id, given_name, family_name, display_name, club_id')
            .in('id', stillMissing);
          if (gpRowsError) throw databaseFailed('the read of global_persons', gpRowsError);
          for (const gp of (gpRows ?? []) as Array<{
            id: string;
            given_name: string | null;
            family_name: string | null;
            display_name: string | null;
            club_id: string | null;
          }>) {
            if (gp.club_id) extraClubIds.add(gp.club_id);
            const name =
              `${gp.given_name ?? ''} ${gp.family_name ?? ''}`.trim() ||
              (gp.display_name ?? '').trim();
            staffRows.push({
              personId: null,
              globalPersonId: gp.id,
              displayName: name,
              clubId: gp.club_id,
            });
          }
        }

        // Resolve any club labels not already cached.
        const newClubIds = Array.from(extraClubIds).filter((id) => !clubById.has(id));
        if (newClubIds.length > 0) {
          const { data: clubRows, error: clubRowsError } = await this.supabase.service
            .from('clubs')
            .select('id, name, abbreviation')
            .in('id', newClubIds);
          if (clubRowsError) throw databaseFailed('the read of clubs', clubRowsError);
          for (const c of (clubRows ?? []) as Array<{
            id: string;
            name: string;
            abbreviation: string | null;
          }>) {
            clubById.set(c.id, { name: c.name, abbreviation: c.abbreviation });
          }
        }

        for (const sr of staffRows) {
          const club = sr.clubId ? (clubById.get(sr.clubId) ?? null) : null;
          byPerson.set(sr.globalPersonId, {
            personId: sr.personId,
            globalPersonId: sr.globalPersonId,
            displayName: sr.displayName,
            clubName: club?.name ?? null,
            clubAbbrev: club?.abbreviation ?? null,
            isReferee: refereeGlobalIds.has(sr.globalPersonId),
            isInstructor: instructorGlobalIds.has(sr.globalPersonId),
            tournaments: [],
          });
        }
      }
    }

    return Array.from(byPerson.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }

  private async getEventTournaments(eventId: string) {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select(
        'id, slug, name, status, color, ruleset_code, max_participants, max_waitlist, entrant_kind, team_rules, format_json',
      )
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of tournaments', error);
    return (data ?? []) as Array<{
      id: string;
      slug: string;
      name: string;
      status: string;
      color: string | null;
      ruleset_code: string | null;
      max_participants: number | null;
      max_waitlist: number | null;
      entrant_kind: EntrantKind;
      /** Read for the readiness row "Team rules" (`compositionCountsOf`); no reader sends it on. */
      team_rules: unknown;
      /** Read for the readiness row of no phase generated: its Fix opens the first part (83). */
      format_json: unknown;
    }>;
  }

  /** The email only for a reader `mayReadContactFields` lets have it: the Clubs page. */
  private async getEventPersons(eventId: string, contact = false) {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select(
        contact
          ? 'id, given_name, family_name, email, club_id, claim_status, global_person_id'
          : 'id, given_name, family_name, club_id, claim_status, global_person_id',
      )
      .eq('event_id', eventId)
      .order('family_name', { ascending: true });
    if (error) throw databaseFailed('the read of persons', error);
    return (data ?? []) as unknown as Array<{
      id: string;
      given_name: string;
      family_name: string;
      email?: string | null;
      club_id: string | null;
      claim_status: string;
      global_person_id: string | null;
    }>;
  }

  private async getRefereeQualificationPersons(eventId: string) {
    const { data, error } = await this.supabase.service
      .from('referee_qualifications')
      .select('person_id')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of referee_qualifications', error);
    return (data ?? []) as Array<{ person_id: string }>;
  }

  /** Pistes configured for the event. */
  private async getEventLiceIds(eventId: string): Promise<string[]> {
    const { data, error } = await this.supabase.service
      .from('lices')
      .select('id')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of lices', error);
    return ((data ?? []) as Array<{ id: string }>).map((lice) => lice.id);
  }

  private async getPoolsForPhases(phaseIds: string[]) {
    if (phaseIds.length === 0) return [] as Array<{ id: string; phase_id: string }>;
    const { data, error } = await this.supabase.service
      .from('pools')
      .select('id, phase_id')
      .in('phase_id', phaseIds);
    if (error) throw databaseFailed('the read of pools', error);
    return (data ?? []) as Array<{ id: string; phase_id: string }>;
  }

  /** Swiss rounds generated so far, for the readiness snapshot. */
  private async getSwissRoundsForPhases(phaseIds: string[]) {
    if (phaseIds.length === 0) return [] as Array<{ id: string; phase_id: string }>;
    const { data, error } = await this.supabase.service
      .from('swiss_rounds')
      .select('id, phase_id')
      .in('phase_id', phaseIds);
    if (error) throw databaseFailed('the read of swiss_rounds', error);
    return (data ?? []) as Array<{ id: string; phase_id: string }>;
  }

  /**
   * Matches of the given phases with just their scheduling coordinates. A
   * match is scheduled only with BOTH `lice_id` and `scheduled_at` — either
   * alone cannot be placed on the board — which is the same predicate the
   * organizer chat's unscheduled-match tool uses. Read page by page: a duty on a bout finds its Pool
   * through this list, so on a list cut short a staffed Pool would read as one with no referee.
   */
  private getMatchScheduleRowsForPhases(phaseIds: string[]) {
    return readEveryRowOfListOrFault<{
      id: string;
      phase_id: string;
      status: string | null;
      pool_id: string | null;
      lice_id: string | null;
      scheduled_at: string | null;
    }>('the read of matches', phaseIds, (ids) =>
      this.supabase.service
        .from('matches')
        .select('id, phase_id, status, pool_id, lice_id, scheduled_at')
        .in('phase_id', ids),
    );
  }

  /**
   * Referee assignments that still stand for the event, pool- or match-scoped.
   * The status filter mirrors the public pool footer: a declined or cancelled
   * row is not cover. Lice-scoped rows are excluded — they staff a piste for a
   * span of time, not a specific pool, so they cannot answer "is this pool
   * refereed". Read page by page: a Pool held bout by bout has a row per bout and role, and on a
   * list cut short a staffed Pool would read as one with no referee.
   */
  private getLiveRefereeAssignmentScopes(eventId: string) {
    return readEveryRowOfListOrFault<{
      id: string;
      pool_id: string | null;
      match_id: string | null;
      person_id: string;
      role: string | null;
    }>('the read of referee_assignments', ['pool', 'match'], (scopes) =>
      this.supabase.service
        .from('referee_assignments')
        .select('id, pool_id, match_id, person_id, role')
        .eq('event_id', eventId)
        .in('scope_type', scopes)
        .in('status', ['assigned', 'confirmed', 'pending']),
    );
  }

  /** How many people hold a duty in each Tournament. The bouts and the duties are read page by page. */
  private async countTournamentRefereeAssignments(eventId: string, tournamentIds: string[]) {
    const counts = new Map<string, number>();
    for (const id of tournamentIds) counts.set(id, 0);
    if (tournamentIds.length === 0) return counts;

    const { data: phases, error: phasesError } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id')
      .in('tournament_id', tournamentIds);
    if (phasesError) throw databaseFailed('the read of phases', phasesError);

    const phaseRows = (phases ?? []) as Array<{ id: string; tournament_id: string }>;
    const phaseToTournament = new Map(phaseRows.map((phase) => [phase.id, phase.tournament_id]));
    if (phaseRows.length === 0) return counts;

    const phaseIds = phaseRows.map((phase) => phase.id);
    const { data: pools, error: poolsError } = await this.supabase.service
      .from('pools')
      .select('id, phase_id')
      .in('phase_id', phaseIds);
    if (poolsError) throw databaseFailed('the read of pools', poolsError);

    const poolToTournament = new Map<string, string>();
    for (const pool of (pools ?? []) as Array<{ id: string; phase_id: string }>) {
      const tournamentId = phaseToTournament.get(pool.phase_id);
      if (tournamentId) poolToTournament.set(pool.id, tournamentId);
    }

    const matches = await readEveryRowOfListOrFault<{ id: string; phase_id: string }>(
      'the read of matches',
      phaseIds,
      (ids) => this.supabase.service.from('matches').select('id, phase_id').in('phase_id', ids),
    );

    const matchToTournament = new Map<string, string>();
    for (const match of matches) {
      const tournamentId = phaseToTournament.get(match.phase_id);
      if (tournamentId) matchToTournament.set(match.id, tournamentId);
    }

    const assignments = await readEveryRowOfListOrFault<{
      id: string;
      person_id: string;
      pool_id: string | null;
      match_id: string | null;
    }>('the read of referee_assignments', [eventId], (ids) =>
      this.supabase.service
        .from('referee_assignments')
        .select('id, person_id, pool_id, match_id')
        .in('event_id', ids),
    );

    const personsByTournament = new Map<string, Set<string>>();
    for (const assignment of assignments) {
      const tournamentId =
        (assignment.pool_id ? poolToTournament.get(assignment.pool_id) : undefined) ??
        (assignment.match_id ? matchToTournament.get(assignment.match_id) : undefined);
      if (!tournamentId) continue;
      const persons = personsByTournament.get(tournamentId) ?? new Set<string>();
      persons.add(assignment.person_id);
      personsByTournament.set(tournamentId, persons);
    }

    for (const [tournamentId, persons] of personsByTournament) {
      counts.set(tournamentId, persons.size);
    }
    return counts;
  }

  private async getClubsForEventScope(
    scope: 'all' | 'event',
    q: string | undefined,
    clubIds: string[],
  ) {
    if (scope === 'event' && clubIds.length === 0) {
      return [] as Array<Record<string, unknown> & { id: string }>;
    }

    let query = this.supabase.service.from('clubs').select('*').is('archived_at', null);
    if (scope === 'event') query = query.in('id', clubIds) as typeof query;
    const value = sanitizePostgrestFilterValue(q ?? '');
    if (value) {
      query = query.or(`name.ilike.%${value}%,abbreviation.ilike.%${value}%`) as typeof query;
    }
    const { data, error } = await query.order('name', { ascending: true });
    if (error) throw databaseFailed('the read of clubs', error);
    return (data ?? []) as Array<Record<string, unknown> & { id: string }>;
  }

  /** The Pools of every pool round, each with its `round` (0313), in their order. */
  private async getPublishedPools(
    phases: ReadonlyArray<{ id: string; round: number }>,
    eventId: string,
  ) {
    if (phases.length === 0) return [];
    const roundOfPhase = new Map(phases.map((phase) => [phase.id, phase.round]));
    // 1. Pools + members: a seat holds a Registration (→ persons → clubs) or a team (0282).
    const { data, error } = await this.supabase.service
      .from('pools')
      .select(
        'id, name, tier, phase_id, pool_members(registration_id, team_id, seed, registrations(id, persons(id, given_name, family_name, clubs(id, name, abbreviation))), teams(id, name, color, logo_url))',
      )
      .in('phase_id', [...roundOfPhase.keys()])
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of pools', error);

    // Supabase types nested joins as arrays even when the FK is one-to-one;
    // the pool-standings service uses the same `as unknown as` shape cast.
    const poolRows = (data ?? []) as unknown as Array<{
      id: string;
      name: string;
      tier: PoolTier | null;
      phase_id: string;
      pool_members: PublicPoolMemberRow[] | null;
    }>;

    const poolIds = poolRows.map((p) => p.id);

    // 2. Referee assignments for these pools — projected as a public-safe
    //    shape (display name + role + status; never auto_assigned or
    //    conflicts_jsonb). The display name comes from the auth.users (if
    //    claimed) or global_persons (if person-scoped) table.
    const refereesByPool = await this.getPublishedRefereesByPool(eventId, poolIds);

    // 2b. Per-pool lice + start time, derived from the pool's matches — drives
    //     the public Pool List's start-time sections + per-card piste badge.
    const scheduleByPool = new Map<string, ReturnType<typeof derivePoolSchedule>>();
    if (poolIds.length > 0) {
      const { data: matchTimeData, error: matchTimeDataError } = await this.supabase.service
        .from('matches')
        .select('pool_id, scheduled_at, lices(name, color_hex)')
        .in('pool_id', poolIds)
        .neq('status', 'voided');
      if (matchTimeDataError) throw databaseFailed('the read of matches', matchTimeDataError);
      const byPool = new Map<string, PoolMatchTimeRow[]>();
      for (const row of (matchTimeData ?? []) as unknown as Array<
        PoolMatchTimeRow & { pool_id: string | null }
      >) {
        if (!row.pool_id) continue;
        const list = byPool.get(row.pool_id) ?? [];
        list.push({ scheduled_at: row.scheduled_at, lices: row.lices });
        byPool.set(row.pool_id, list);
      }
      for (const id of poolIds) {
        scheduleByPool.set(id, derivePoolSchedule(byPool.get(id) ?? []));
      }
    }

    // 3. Compose the public payload. `standings` stays empty here —
    //    the public tournament page hydrates per-pool standings via
    //    Realtime / a dedicated endpoint.
    return poolRows.map((pool) => ({
      id: pool.id,
      name: pool.name,
      round: roundOfPhase.get(pool.phase_id) ?? 1,
      tier: pool.tier ?? null,
      liceName: scheduleByPool.get(pool.id)?.liceName ?? null,
      liceColorHex: scheduleByPool.get(pool.id)?.liceColorHex ?? null,
      startAt: scheduleByPool.get(pool.id)?.startAt ?? null,
      members: (pool.pool_members ?? []).map(publicPoolMember).sort((a, b) => {
        // Members sorted by seed (lowest first), with unseeded last.
        const aSeed = a.seed ?? Number.POSITIVE_INFINITY;
        const bSeed = b.seed ?? Number.POSITIVE_INFINITY;
        return aSeed - bSeed;
      }),
      referees: refereesByPool.get(pool.id) ?? [],
      standings: [],
    }));
  }

  /**
   * For each pool, its referees projected for public consumption, a crew held bout by bout
   * included (`published-pool-crews.ts`): the Event's order of its roles, then by name. Never
   * exposes auto_assigned / conflicts_jsonb / candidate suggestions — those are admin-only signals.
   */
  private async getPublishedRefereesByPool(
    eventId: string,
    poolIds: string[],
  ): Promise<Map<string, PublicRefereeChip[]>> {
    const byPool = new Map<string, PublicRefereeChip[]>();
    const crews = await publishedPoolCrews(this.supabase.service, eventId, poolIds);
    if (crews.size === 0) return byPool;

    const { nameById, skillById } = await this.resolveRefereeChipMaps([...crews.values()].flat());
    for (const [poolId, crew] of crews) {
      const chips = crew
        .map((r) => ({
          role: r.role,
          roleLabel: skillById.get(r.role ?? '')?.name ?? null,
          displayName: r.person_id ? (nameById.get(r.person_id) ?? '—') : '—',
          status: r.status,
          skillColor: skillById.get(r.role ?? '')?.color ?? 'slate',
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      byPool.set(poolId, inRoleOrder(chips, skillById));
    }
    return byPool;
  }

  /**
   * Shared referee-chip resolution for the public pool + bracket footers:
   * display names via global_persons (given+family), and each role's name,
   * colour and place in the Event's order (`fetchRefereeSkillIndex`).
   * Post-0063 `referee_assignments.person_id` is NOT
   * NULL, so every row resolves through the single global_persons lookup —
   * no Supabase-user-id fallback. `role` carries the referee_skills.id string
   * (e.g. 'arbitre_assesseur') → the colour token used to tint the chip.
   */
  private async resolveRefereeChipMaps(
    rows: Array<{ role: string | null; person_id: string | null }>,
  ): Promise<{ nameById: Map<string, string>; skillById: Map<string, RefereeSkill> }> {
    const nameById = new Map<string, string>();

    const personIds = Array.from(
      new Set(rows.map((r) => r.person_id).filter((id): id is string => !!id)),
    );
    if (personIds.length > 0) {
      const { data: personRows, error: personRowsError } = await this.supabase.service
        .from('global_persons')
        .select('id, given_name, family_name')
        .in('id', personIds);
      if (personRowsError) throw databaseFailed('the read of global_persons', personRowsError);
      for (const p of (personRows ?? []) as Array<{
        id: string;
        given_name: string | null;
        family_name: string | null;
      }>) {
        const name = `${(p.given_name ?? '').trim()} ${(p.family_name ?? '').trim()}`.trim();
        if (name) nameById.set(p.id, name);
      }
    }

    const skillById = await fetchRefereeSkillIndex(
      this.supabase.service,
      rows.map((r) => r.role).filter((r): r is string => !!r),
    );
    return { nameById, skillById };
  }

  /**
   * For each bracket match, return the confirmed + pending referee slots
   * (scope_type='match') projected for public consumption — the mirror of
   * getPublishedRefereesByPool, keyed by match_id. Never exposes admin-only
   * signals (auto_assigned / conflicts_jsonb / candidate suggestions).
   */
  private async getPublishedRefereesByMatch(
    eventId: string,
    matchIds: string[],
  ): Promise<Map<string, PublicRefereeChip[]>> {
    const byMatch = new Map<string, PublicRefereeChip[]>();
    if (matchIds.length === 0) return byMatch;

    // In pieces, as the bracket's bouts (a bracket of 256 has 255 bouts); a refusal a fault.
    const rows = await readEveryRowOfListOrFault<{
      id: string;
      match_id: string | null;
      role: string | null;
      status: string;
      person_id: string | null;
    }>('the read of referee_assignments', matchIds, (ids) =>
      this.supabase.service
        .from('referee_assignments')
        .select('id, match_id, role, status, person_id')
        .eq('event_id', eventId)
        .eq('scope_type', 'match')
        .in('match_id', ids)
        .in('status', ['assigned', 'confirmed', 'pending']),
    );
    if (rows.length === 0) return byMatch;

    const { nameById, skillById } = await this.resolveRefereeChipMaps(rows);

    for (const r of rows) {
      if (!r.match_id) continue;
      const displayName = r.person_id ? (nameById.get(r.person_id) ?? '—') : '—';
      const skill = skillById.get(r.role ?? '');
      const skillColor = skill?.color ?? 'slate';
      const list = byMatch.get(r.match_id) ?? [];
      const roleLabel = skill?.name ?? null;
      list.push({ role: r.role, roleLabel, displayName, status: r.status, skillColor });
      byMatch.set(r.match_id, list);
    }
    return byMatch;
  }

  private async getPublishedBracket(phase: Record<string, unknown>, eventId: string) {
    const phaseId = phase['id'] as string;
    const { data, error } = await this.supabase.service
      .from('bracket_slots')
      .select(
        `id, round, position, source_a_ref, source_b_ref, registration_a_id, registration_b_id, ${SLOT_TEAM_EMBEDS}`,
      )
      .eq('phase_id', phaseId)
      .order('round', { ascending: true });
    if (error) throw databaseFailed('the read of bracket_slots', error);

    type RawSlot = EmbeddedSlotSides & {
      id: string;
      round: number;
      position: number;
      source_a_ref: string | null;
      source_b_ref: string | null;
    };
    // A many-to-one embed is one row, not the array the untyped client infers.
    const rawSlots = (data ?? []) as unknown as RawSlot[];
    const slotIds = rawSlots.map((s) => s.id);

    // Enrich slots with the same shape the admin's BracketView consumes —
    // matches keyed by bracket_slot_id (status + scores + matchId), and
    // registrations referenced by either side (with persons + clubs
    // embeds for the fighter name + club abbreviation).
    const matchBySlot = new Map<
      string,
      WinnerOfBout & {
        id: string;
        status: string;
        red_score: number | null;
        blue_score: number | null;
        match_number_label: string | null;
        liceName: string | null;
        board: ListBoard;
      }
    >();
    // A fault is not "no bout played": the bracket would show every slot unfought. In pieces: a
    // bracket of 256 has 255 slots.
    const matchRows = await boutsOfSlots<{
      id: string;
      bracket_slot_id: string;
      status: string;
      red_score: number | null;
      blue_score: number | null;
      winner_registration_id: string | null;
      winner_team_id: string | null;
      match_number_label: string | null;
      lices: { name: string | null } | null;
    }>(
      this.supabase.service,
      'id, bracket_slot_id, status, red_score, blue_score, winner_registration_id, winner_team_id, match_number_label, lice_id, lices(name), ' +
        // Each bout's board (slice 6, call 36): its round wins, its copy, its phase.
        `${LIST_BOARD_ROUNDS}, ${LIST_BOARD_RULES}, phases(type)`,
      slotIds,
    );
    for (const m of matchRows) {
      matchBySlot.set(m.bracket_slot_id, {
        id: m.id,
        status: m.status,
        red_score: m.red_score,
        blue_score: m.blue_score,
        winner_registration_id: m.winner_registration_id,
        winner_team_id: m.winner_team_id,
        match_number_label: m.match_number_label,
        liceName: m.lices?.name ?? null,
        board: listBoardOf(m),
      });
    }

    type Club = { name: string | null; abbreviation: string | null };
    const regIds = Array.from(
      new Set(
        rawSlots
          .flatMap((s) => [s.registration_a_id, s.registration_b_id])
          .filter((v): v is string => Boolean(v)),
      ),
    );
    // In pieces, a refusal a fault: read as none, every Fighter of the bracket went unnamed.
    const regRows = await readEveryRowOfListOrFault<Record<string, unknown>>(
      'the read of registrations',
      regIds,
      (ids) =>
        this.supabase.service
          .from('registrations')
          .select('id, persons(given_name, family_name, clubs(name, abbreviation))')
          .in('id', ids),
    );
    const regById = new Map<string, RegistrationEmbed<Club>>();
    for (const r of regRows as unknown as RegistrationEmbed<Club>[]) regById.set(r.id, r);

    // Referees per bracket match (scope_type='match'), mirroring the pool footer.
    const matchIds = Array.from(new Set(Array.from(matchBySlot.values()).map((m) => m.id)));
    const refereesByMatch = await this.getPublishedRefereesByMatch(eventId, matchIds);

    const enrichedSlots = rawSlots.map((s): BracketSlotWire => {
      const match = matchBySlot.get(s.id) ?? null;
      return {
        id: s.id,
        round: s.round,
        position: s.position,
        // Names, clubs, side keys and the typed sides (call 6 of 1c-1).
        ...bracketSlotSides(s, match, regById, (club) => club?.abbreviation ?? club?.name ?? null),
        redScore: match?.red_score ?? null,
        blueScore: match?.blue_score ?? null,
        ...(match?.board ?? NO_BOUT_BOARD),
        // Forfeits can complete a match with the lower score winning — the
        // final ranking must read the recorded winner, not compare scores.
        winnerRegistrationId: match?.winner_registration_id ?? null,
        status: match?.status ?? 'scheduled',
        matchId: match?.id ?? null,
        redRegistrationId: s.registration_a_id,
        blueRegistrationId: s.registration_b_id,
        source_a_ref: s.source_a_ref,
        source_b_ref: s.source_b_ref,
        liceName: match?.liceName ?? null,
        referees: match?.id ? (refereesByMatch.get(match.id) ?? []) : [],
      };
    });

    const config = (phase['config_json'] ?? {}) as Record<string, unknown>;
    return {
      bracketSlots: enrichedSlots,
      bracketSize: Number(config['bracketSize'] ?? 0),
      // Who holds a place in the bracket, from the slots above: the public Standings tab's
      // "In the bracket" (rulings 1390, 1400). The slots already show each side's id.
      seatedEntrantIds: bracketEntrantIdsOf(rawSlots),
      mainBracketSize: Number(config['mainBracketSize'] ?? config['bracketSize'] ?? 0),
      byeCount: Number(config['byeCount'] ?? 0),
      byeSeedCount: Number(config['byeSeedCount'] ?? 0),
      playInMatchCount: Number(config['playInMatchCount'] ?? 0),
      hasPlayInRound: Boolean(config['hasPlayInRound'] ?? false),
      bracketRounds: Number(config['rounds'] ?? 0),
      // Shape, so the public bracket renders double-elim as WB/LB/GF lanes and
      // ranks it by losers-bracket exit rather than by first loss. The podium
      // fields matter for the SAME reason: in bronze mode gold and silver come
      // from the winners-bracket final, and with a repechage cutoff the
      // pre-cutoff winners-bracket losers ARE eliminated on one loss.
      phaseType:
        phase['type'] === 'double_elim' ? ('double_elim' as const) : ('single_elim' as const),
      wbRounds: config['wbRounds'] === undefined ? null : Number(config['wbRounds']),
      lbRounds: config['lbRounds'] === undefined ? null : Number(config['lbRounds']),
      // Defaults reproduce the classical bracket that phases predating these
      // options were generated as.
      secondChanceTarget:
        config['secondChanceTarget'] === 'bronze' ? ('bronze' as const) : ('gold' as const),
      bronzeMatch: config['bronzeMatch'] === undefined ? null : Boolean(config['bronzeMatch']),
      repechageEntryRound:
        config['repechageEntryRound'] === undefined ? null : Number(config['repechageEntryRound']),
    };
  }

  /** What "Start from" offers in the wizard of `eventId` (ruling 1886). */
  async listTournamentSources(eventId: string, userId: string) {
    const { organization_id } = (await this.getEventById(eventId)) as { organization_id: string };
    await this.orgs.assertOrgRole(organization_id, userId, 'admin');
    return listTournamentSources(this.supabase.service, eventId, organization_id);
  }

  async createTournament(eventId: string, dto: CreateTournamentDto, userId: string) {
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );
    const { data: existing, error: existingError } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId)
      .eq('slug', dto.slug)
      .maybeSingle();
    if (existingError) throw databaseFailed('the read of tournaments', existingError);

    if (existing)
      throw new ConflictException(`Tournament slug "${dto.slug}" already exists in this event`);

    const { startFrom } = dto;
    if (startFrom) {
      const { organization_id } = event as { organization_id: string };
      const made = await insertFromAnother(
        this.supabase.service,
        { id: eventId, organization_id },
        { ...dto, startFrom },
      );
      await this.stampTournamentContentHash(made.id);
      return made;
    }

    const entrantKind = dto.entrantKind ?? 'individual';
    assertFitsKind(entrantKind, dto);

    // Seed ruleset_config from the ruleset's defaults so a freshly created
    // tournament inherits per-ruleset match-format defaults out of the box.
    const code = dto.rulesetCode ?? 'TF_v1';
    const version = await this.usableRulesetVersion(code, dto.rulesetVersion, event, userId);
    const rulesetDefaults = await resolveRulesetConfigDefaults(this.supabase, code, version);
    const kind = await scoringKindOf(this.supabase, this.registry, code, version);
    // An explicit caller override wins, merged onto the defaults exactly the
    // way a move to the pair merges one (`settingsOfSeed`: a club formula keeps
    // only its own seed and the override, ruling "Club move", 2026-10-20).
    // `rulesetConfig` was accepted by the create DTO and then silently
    // discarded, so a caller pinning e.g. matchFormat.pointCap at creation
    // watched it vanish — the same bug its sibling `scoringConfig` was fixed for.
    //
    // Validated ONLY when an override is present. The defaults alone are stored
    // unvalidated today (a club ruleset's seed is any shape), so parsing them
    // here would newly 400 creates that work today.
    const rulesetConfig = dto.rulesetConfig
      ? settingsOfSeed({
          code,
          kind,
          seed: rulesetDefaults,
          patch: dto.rulesetConfig,
          entrant: entrantKind,
        })
      : rulesetDefaults;

    // Seed scoring_config_json from the ruleset's grammar, so the referee's pad
    // reflects the ruleset a federation actually chose instead of FFAMHE's
    // +2/+1 hardcoded default. Until now the column stayed NULL until a PATCH,
    // and `GET /match-config` substituted DEFAULT_SCORING_CONFIG for NULL — so
    // a ruleset scoring head/torso/limb still got the two federal buttons.
    const grammar = await resolveRulesetGrammar(this.supabase, this.registry, code, version);
    if (dto.rulesetConfig) assertRulesetOffers(grammar, rulesetConfig);
    // An explicit caller override still wins, merged the way a PATCH merges —
    // this stops the create DTO's `scoringConfig` being the silently-dropped
    // field it is today. Normalize once, so the stored blob is byte-identical
    // to what every other write path produces.
    const builtIn = isSystemRuleset(this.registry, code, version);
    const seed = buildSeededScoringConfig(grammar, rulesetConfig, { kind, builtIn });
    const scoringConfig = normalizeTournamentScoringConfig(
      deepMergeJson(seed, dto.scoringConfig ?? {}),
    );

    // Strict catalog-only weapon: a non-empty value must resolve to an active
    // weapon_catalog entry (throws 400 otherwise); the canonical name is stored.
    const weapon = dto.weapon?.trim()
      ? await resolveCatalogWeapon(this.supabase.service, dto.weapon)
      : null;

    // Pin the penalty ruleset's current version so the content-hash reads the
    // frozen snapshot for exactly what was pinned.
    const penaltyRulesetVersion = dto.penaltyRulesetId
      ? await this.pinnablePenaltyVersion(event, dto.penaltyRulesetId)
      : null;

    const { data, error } = await this.supabase.service
      .from('tournaments')
      .insert({
        event_id: eventId,
        slug: dto.slug,
        name: dto.name.trim(),
        weapon,
        ruleset_code: code,
        // Persist the registry-canonical version ('1' -> '1.0.0'), not the raw
        // shorthand: the @myclash/rulesets registry keys built-ins as
        // `${code}@1.0.0`, and downstream reads (e.g. pool-standings) look the
        // ruleset up by this stored version with no normalization of their own.
        ruleset_version: version,
        penalty_ruleset_id: dto.penaltyRulesetId ?? null,
        penalty_ruleset_version: penaltyRulesetVersion,
        // Before the stamp below, which reads it: the organiser's changes (ruling 65).
        forfeit_rules: dto.forfeitRules ? applyForfeitPatch(null, dto.forfeitRules) : null,
        format_json: dto.format ?? null,
        color: dto.color ?? null,
        // Capacity caps from the wizard's first step. Null
        // (or omitted) = no cap, same semantics as the settings
        // page's UpdateTournamentDto path.
        max_participants: dto.maxParticipants ?? null,
        max_waitlist: dto.maxWaitlist ?? null,
        entrant_kind: entrantKind,
        team_default_size: dto.teamDefaultSize ?? null,
        blind_line_up: dto.blindLineUp ?? false,
        status: 'draft',
        ruleset_config: rulesetConfig,
        scoring_config_json: scoringConfig,
        // Null unless the wizard made it: no step, no "Resume setup" in the list.
        wizard_step: dto.wizardStep ?? null,
      })
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of tournaments', error);

    // Pin the ruleset version: subsequent edits to (code, version) must
    // bump a new version instead of mutating in place. Freeze on the same
    // canonical version we stored above (a no-op for system rulesets).
    await freezeRulesetVersion(this.supabase, code, version);
    // Pin the penalty ruleset too: snapshot + freeze its current version so the
    // pinned definition is captured immutably (best-effort; no-op for the
    // built-in). Immutability itself is enforced by the penalties edit-guard.
    if (dto.penaltyRulesetId) {
      await freezePenaltyRulesetVersion(this.supabase, dto.penaltyRulesetId, userId);
    }
    // Stamp the tournament's effective content-hash identity (matches copy it at
    // generation). After the penalty freeze so the pinned snapshot exists.
    await this.stampTournamentContentHash((data as { id: string }).id);

    return data;
  }

  /**
   * Return the full tournament row to a scorekeeper+ of the owning org.
   *
   * Used by the tournament-creation wizard's last step to hydrate the
   * match-format form against the row just created. Mirrors the read +
   * org-role assertion that updateTournament does at the top, but with a
   * lower role threshold (scorekeeper, not admin) — read access should be
   * available to anyone running the tournament, not just admins.
   *
   * `viewer_may_edit` is true when the reader holds admin or higher in the Tournament's club: the
   * role bar of the settings saves, so the settings page closes them for anyone else (ruling 101).
   * `entrant_count` is what the kind trigger counts: every Registration and every team.
   * The re-pin (owner), an archived Event and the platform read-only mode refuse on their own.
   */
  async getTournamentById(tournamentId: string, userId: string) {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('*')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const event = await this.getEventById((data as { event_id: string }).event_id);
    const role = await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'scorekeeper',
    );

    // Enrich with the ruleset's own grammar so admin surfaces stop asking
    // `rulesetCode === 'TF_v1'` to decide whether to offer afterblow controls.
    // That literal hid the controls from every custom ruleset that HAS
    // afterblow, and showed them for a ruleset that does not.
    const row = data as { ruleset_code?: string | null; ruleset_version?: string | null };
    const code = row.ruleset_code ?? 'TF_v1';
    const version = normalizeRulesetVersion(row.ruleset_version ?? '1');
    const grammar = await resolveRulesetGrammar(this.supabase, this.registry, code, version);
    // Whether the tournament points at the LOCKED built-in format (grey the
    // coded controls + offer "Customise this format") or at a base_code fork of
    // one (the controls are the org's to edit). ruleset_base_code is the coded
    // algorithm a fork reuses, so the admin UI knows a fork of TF_v1 still owns
    // winBonus/targets even though its code is no longer 'TF_v1'.
    const isSystem = isSystemRuleset(this.registry, code, version);
    const baseCode = isSystem ? null : await this.baseCodeOf(code);
    return {
      ...(data as Record<string, unknown>),
      ruleset_grammar: grammar,
      ruleset_is_system: isSystem,
      ruleset_base_code: baseCode,
      viewer_may_edit: roleAtLeast(role, 'admin'),
      // Above zero, the kind is fixed: the screens say so before a save is refused.
      entrant_count: await countTournamentEntrants(this.supabase.service, tournamentId),
      // S3: which phases exist, and whether the bracket started (the Format tab closes by them).
      ...(await phasesOfRead(this.supabase.service, tournamentId)),
    };
  }

  /** The coded ruleset a club's copy reuses, or null. */
  private async baseCodeOf(code: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .select('base_code')
      .eq('code', code)
      .maybeSingle();
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    return (data as { base_code: string | null } | null)?.base_code ?? null;
  }

  /**
   * What a Tournament on its pair starts from, at the PINNED version: the "Modified" badge and
   * Reset compare with it (operator ruling 51). Read by `GET /tournaments/:id` beside
   * `getTournamentById`, after its role check.
   */
  async rulesSeedOf(row: Record<string, unknown>): Promise<RulesSeed> {
    const { code, version } = pairOf(row);
    return rulesSeedOf(this.rulesDeps(), code, version);
  }

  /**
   * A Tournament's settings save. `checkOnly` (Claude's settings draft, slice S5, review M2) asks
   * every check up to the write and stops there: no write, no follow-up, null answered. An
   * audited save asked with it runs its checks up to the record's write and writes no record:
   * the "changes no rule" 400 and the Fighters' follow check come after the stop, so they are not
   * asked (Claude's draft sends no audit; the stop is there so `checkOnly` never writes, whoever
   * asks). The refusals only a
   * trigger makes (a kind settled by its entrants or phases, a format below its rounds, a League
   * link) stay the write's: the caller asks them through their own reads.
   */
  async updateTournament(
    tournamentId: string,
    dto: UpdateTournamentDto,
    userId: string,
    opts: { checkOnly?: true } = {},
  ) {
    // Read the full current row so we can deep-merge any nested JSONB fields the
    // caller included in the patch. Without this, a wizard step saving only one
    // nested key would wipe everything else under that JSONB column.
    const { data: current, error: readError } = await this.supabase.service
      .from('tournaments')
      .select('*')
      .eq('id', tournamentId)
      .maybeSingle();

    if (readError) throw databaseFailed('the read of tournaments', readError);
    if (!current) throw new NotFoundException(`Tournament ${tournamentId} not found`);

    const event = await this.getEventById((current as { event_id: string }).event_id);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );

    const currentJson = current as Record<string, unknown>;
    const eventRow = event as Record<string, unknown>;
    // Strict: a row read without its kind is not an individual Tournament (call 8).
    const entrant = kindInForce(storedKind(currentJson['entrant_kind']), dto);
    assertFitsKind(entrant, dto);
    assertOneWeaponSource(currentJson, dto);
    assertTeamRulesFit(entrant, currentJson, dto);
    // Does this save move the pair: the ONE answer, asked by the audited form and the switch.
    const currentCode = currentJson['ruleset_code'] as string | undefined;
    const currentVersionRaw = currentJson['ruleset_version'] as string | undefined;
    const currentVersion = currentVersionRaw
      ? normalizeRulesetVersion(currentVersionRaw)
      : undefined;
    const dtoVersion = dto.rulesetVersion ? normalizeRulesetVersion(dto.rulesetVersion) : undefined;
    const codeChanged = dto.rulesetCode !== undefined && dto.rulesetCode !== currentCode;
    const versionChanged = dtoVersion !== undefined && dtoVersion !== currentVersion;
    // The audited form, checked before anything is built: authz above, then closed, stale, name,
    // shape (the plan's order; ruling 148 for "closed").
    if (dto.audit) {
      assertRulesOpen(currentJson, eventRow);
      assertReadAsExpected(currentJson, dto.audit.expected);
      assertConfirmedName(dto.audit.confirm, currentJson);
      assertAuditedSaveShape(
        dto as unknown as Record<string, unknown>,
        codeChanged || versionChanged,
      );
    }
    // One read of the clock per save, whichever door asks first; a failed read is the same 503 at
    // every door (`rules_check_unavailable`), never "nothing started".
    let clockRead: Promise<RulesClock> | undefined;
    const clockNow = () =>
      (clockRead ??= failClosed(this.logger, tournamentId, () =>
        tournamentClockOf(this.supabase.service, tournamentId),
      ));
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.weapon !== undefined) {
      const submitted = dto.weapon?.trim() ?? '';
      const currentWeapon = String(currentJson['weapon'] ?? '').trim();
      if (!submitted) {
        updates['weapon'] = null;
      } else if (submitted === currentWeapon) {
        // Legacy escape hatch: an unchanged value is accepted even if it's not
        // in the catalog, so editing a tournament whose weapon predates the
        // catalog (or was later deactivated) never 400s on unrelated saves.
        updates['weapon'] = currentJson['weapon'];
      } else {
        updates['weapon'] = await resolveCatalogWeapon(this.supabase.service, submitted);
      }
    }
    if (dto.status !== undefined) updates['status'] = dto.status;
    if (dto.rulesetCode !== undefined) updates['ruleset_code'] = dto.rulesetCode;
    // Stored canonical, as createTournament stores it: a picker compares the
    // pair with the registry's versions, and "1" names no registered one.
    if (dto.rulesetVersion !== undefined) {
      updates['ruleset_version'] = normalizeRulesetVersion(dto.rulesetVersion);
    }
    if (dto.penaltyRulesetId !== undefined) updates['penalty_ruleset_id'] = dto.penaltyRulesetId;
    if (dto.color !== undefined) updates['color'] = dto.color;
    if (dto.logoUrl !== undefined) updates['logo_url'] = dto.logoUrl;
    // Slice 4: capacity caps. null clears the cap; operator leaves blank
    // for no limit, fills in for a hard ceiling.
    if (dto.maxParticipants !== undefined) updates['max_participants'] = dto.maxParticipants;
    if (dto.maxWaitlist !== undefined) updates['max_waitlist'] = dto.maxWaitlist;
    if (dto.presentationFrom !== undefined) updates['presentation_from'] = dto.presentationFrom;
    Object.assign(
      updates,
      kindColumnsOfSave(currentJson['entrant_kind'], dto, currentJson['format_json']),
    );
    const formatColumn = await formatColumnOfSave(
      this.supabase.service,
      { id: tournamentId, status: currentJson['status'], format_json: currentJson['format_json'] },
      dto.format,
    );
    Object.assign(updates, formatColumn);
    Object.assign(
      updates,
      await seatWeaponsColumnOf(this.supabase.service, currentJson['seat_weapons'], dto),
    );
    Object.assign(updates, await armouryColumnOf(this.supabase.service, dto));

    // Monotonic: the operator can jump back and re-save an earlier step, and
    // that must not un-complete the later ones. Recorded rather than inferred —
    // every blob the old heuristic read is written by the server itself.
    if (dto.wizardStep !== undefined) {
      const current = currentJson['wizard_step'];
      const previous = typeof current === 'number' ? current : 0;
      updates['wizard_step'] = Math.max(previous, dto.wizardStep);
    }
    if (dto.scoringConfig !== undefined) {
      const merged = deepMergeJson(currentJson['scoring_config_json'] ?? {}, dto.scoringConfig);
      updates['scoring_config_json'] = normalizeTournamentScoringConfig(merged);
    }
    if (dto.lockConfig !== undefined) {
      const merged = deepMergeJson(currentJson['lock_config_json'] ?? {}, dto.lockConfig);
      updates['lock_config_json'] = normalizeTournamentLockConfig(merged);
    }
    if (codeChanged || versionChanged) {
      // Guard the score-changing swap. Standings resolve the tournament's LIVE
      // ruleset pointer at read time (pool-standings.service.ts), so switching
      // ruleset once matches are scored silently re-ranks recorded results.
      // An ordinary settings PATCH must never do that: a mid-event ruleset
      // change has to go through the audited re-pin flow (typed confirmation +
      // justification + public disclosure). The score-preserving "Customise
      // this format" fork re-points via repointTournamentToRuleset, not here,
      // so it is intentionally unaffected. Coded: the screen sends the owner to the re-pin.
      if (clockLocks(await clockNow()))
        throw needsAudit(
          [],
          'This tournament has started, so its ruleset moves only through the audited re-pin.',
        );
      // A built-in's other version keeps the stored settings and buttons; another
      // code, or a club ruleset's other version, starts from that pair's (ruling
      // "Draft switch"; the display stays). What is sent beside it goes on top.
      // No version named: the code's latest/current.
      const nextCode = dto.rulesetCode ?? currentCode ?? 'TF_v1';
      const nextVersion = await this.usableRulesetVersion(nextCode, dtoVersion, event, userId);
      updates['ruleset_version'] = nextVersion;
      const next = await nextOfMove(this.rulesDeps(), {
        fromCode: currentCode ?? 'TF_v1',
        toCode: nextCode,
        toVersion: nextVersion,
        storedSettings: currentJson['ruleset_config'],
        storedScoring: currentJson['scoring_config_json'],
        patch: dto.rulesetConfig,
        entrant,
      });
      updates['ruleset_config'] = next.rulesetConfig;
      if (next.seededScoring) {
        const seeded = deepMergeJson(next.seededScoring, dto.scoringConfig ?? {});
        updates['scoring_config_json'] = normalizeTournamentScoringConfig(seeded);
      }
    } else if (dto.rulesetConfig !== undefined) {
      // Same ruleset: what it stored with what was sent on top, nothing filled
      // in (rulings 48, 49). It used to back-fill the ruleset's defaults, so an
      // untouched field of a sparse club row was saved as a value nobody chose.
      updates['ruleset_config'] = await offeredSettingsOfSave(
        this.rulesDeps(),
        pairOf(currentJson),
        {
          stored: currentJson['ruleset_config'],
          patch: dto.rulesetConfig,
          entrant,
        },
      );
    }
    const settingsLeft = updates['ruleset_config'] ?? currentJson['ruleset_config'];
    assertKindSwitchPlayable(currentJson['entrant_kind'], dto, settingsLeft);

    // Penalty re-pin guard: the same posture as the scoring swap above. Recorded
    // penalties are denormalised (past cards keep their effect), but swapping the
    // penalty ruleset once matches are scored would apply a different sanction
    // ladder/cost to later cards than the ones already recorded — lock it to
    // pre-scoring edits.
    const currentPenaltyRulesetId = (currentJson['penalty_ruleset_id'] as string | null) ?? null;
    const nextPenaltyRulesetId =
      dto.penaltyRulesetId !== undefined ? (dto.penaltyRulesetId ?? null) : currentPenaltyRulesetId;
    const penaltyChanged = nextPenaltyRulesetId !== currentPenaltyRulesetId;
    if (penaltyChanged) {
      if (clockLocks(await clockNow())) throw cardChangeLocked('tournament');
      // Re-pin the penalty version so the content-hash tracks the new snapshot.
      updates['penalty_ruleset_version'] = nextPenaltyRulesetId
        ? await this.pinnablePenaltyVersion(event, nextPenaltyRulesetId)
        : null;
    }
    // The Tournament's changes of its forfeit rules lock on the same clock (ruling 73), with the
    // same race (`tournament-clock.ts`). Two saves at once: each patches the changes it read, and
    // the later write is refused 409, as a `scoring_config_json` save is (`writeTournamentSave`).
    const forfeit = forfeitChangesOfSave(currentJson['forfeit_rules'], dto.forfeitRules);
    if (forfeit.changed) updates['forfeit_rules'] = forfeit.next;

    // The scoring settings and the forfeit rules lock on the clock, key by key (a move of the pair
    // was refused above); a locked change goes through the audit (rulings 142, 147).
    const scoringTouched = 'ruleset_config' in updates || 'scoring_config_json' in updates;
    const settingsTouched = scoringTouched || forfeit.changed;
    if (dto.audit || (settingsTouched && !codeChanged && !versionChanged)) {
      const candidate = { ...currentJson, ...updates };
      const lock = await lockOfSettingsSave(
        {
          rulesHash: () => this.rulesHash(),
          clock: clockNow,
          cardRules: async () =>
            (await tournamentCardRules(this.supabase.service, tournamentId)).cardRules,
          logger: this.logger,
        },
        currentJson,
        candidate,
        { audited: dto.audit !== undefined, scoring: scoringTouched, forfeit: forfeit.changed },
      );
      if (dto.audit) {
        if (opts.checkOnly) return null;
        return this.writeAuditedSettings(currentJson, candidate, lock, dto.audit, userId);
      }
      if (lock.locked) {
        assertRulesOpen(currentJson, eventRow);
        const fighters = lock.forfeit?.follows
          ? await previewFighters(this.fighterDeps(), tournamentId, lock.forfeit)
          : [];
        throw needsAudit(
          lock.changes,
          'This tournament has started: these rules need the audit.',
          fighters,
        );
      }
    }

    if (opts.checkOnly) return null;
    const scoringChanged =
      codeChanged ||
      versionChanged ||
      penaltyChanged ||
      forfeit.changed ||
      dto.rulesetConfig !== undefined ||
      dto.scoringConfig !== undefined;
    // The fingerprint rides in the save's own write, so a ceremony landing in between is refused
    // by the condition below rather than overwritten by a stale hash.
    if (scoringChanged) await this.hashIntoSave(currentJson, updates, penaltyChanged);
    const formatChanged = 'format_json' in formatColumn;
    const data = await this.writeTournamentSave(currentJson, updates, formatChanged);
    // The pair moved: its version is pinned now, as a create pins it.
    if (codeChanged || versionChanged) await this.freezePairOf({ ...currentJson, ...updates });
    // Freeze the newly-pinned penalty ruleset's current version (best-effort).
    if (penaltyChanged && nextPenaltyRulesetId) {
      await freezePenaltyRulesetVersion(this.supabase, nextPenaltyRulesetId, userId);
    }
    const before = current as { id: string; event_id: string; status: string };
    await this.afterTournamentStatus(before, dto.status);
    if (formatChanged) await this.settleAfterFormatSave(tournamentId);
    await endPresentationsOnChange(
      this.supabase.service,
      currentJson,
      dto.presentationFrom,
      this.logger,
    );
    // The bouts not yet started follow (operator, 2026-10-11). Also when the
    // PATCH names the ruleset the Tournament already has: a second send of the
    // same form then repairs a restamp that failed. LAST: it can throw, and
    // the steps of a status change above must not be skipped by it.
    if (scoringChanged || dto.rulesetCode !== undefined || dto.rulesetVersion !== undefined) {
      await restampUnstartedMatches(this.supabase.service, tournamentId);
    }
    return data;
  }

  /**
   * The audited settings save: one write of the rules and their record (`writeAuditedRules`, kind
   * `settings`), the pair kept. Its bucket diff compares the stored pair with itself, both configs.
   * Then, when what a settle reads moved, the Fighters follow (ruling 143), after the write and
   * never undoing it: who did not follow is answered by name (ruling 144).
   */
  private async writeAuditedSettings(
    read: Record<string, unknown>,
    candidate: Record<string, unknown>,
    lock: SaveLock,
    audit: { justification: string },
    userId: string,
  ) {
    const { changes } = lock;
    if (changes.length === 0) {
      throw new BadRequestException({
        code: RULES_CHANGE_CODES.unchanged,
        message: 'This save changes no rule.',
      });
    }
    // The follow's collaborators are asked for BEFORE the write: a wiring fault writes nothing.
    const follow = this.rulesFollowOf(lock.forfeit);
    const { code, version } = pairOf(read);
    const diff = await this.computeRulesetBucketDiff(
      { code, version, config: (read['ruleset_config'] as Record<string, unknown>) ?? {} },
      { code, version, config: (candidate['ruleset_config'] as Record<string, unknown>) ?? {} },
    );
    const written = await writeAuditedRules(this.auditedDeps(), {
      kind: 'settings',
      read,
      next: {
        rulesetCode: String(read['ruleset_code'] ?? code),
        rulesetVersion: String(read['ruleset_version'] ?? version),
        rulesetConfig: candidate['ruleset_config'],
        scoringConfig: candidate['scoring_config_json'],
        forfeitRules: (candidate['forfeit_rules'] as ForfeitChanges | null | undefined) ?? null,
      },
      actorUserId: userId,
      justification: audit.justification,
      diff,
      changes,
    });
    return {
      tournament: written.row,
      rulesetChange: {
        changes,
        readBackFailed: written.readBackFailed,
        ...(await followNamed(follow, String(read['id']), { userId })),
      },
    };
  }

  /** What the Fighters' follow of a save needs, when what a settle reads moved; else null. */
  private rulesFollowOf(side: ForfeitSide | null): RulesFollow | null {
    if (!side?.follows) return null;
    return { side, status: this.fighterStatusService(), labels: this.fighterDeps().labels };
  }

  /** The status settle, which the Fighters' follow cannot go without: its absence is a wiring fault. */
  private fighterStatusService(): FighterStatusService {
    if (!this.fighterStatus)
      throw new Error('The Fighters cannot follow a rules change: the status settle is not wired.');
    return this.fighterStatus;
  }

  /** What naming the Fighters of a rules change reads; the label reader is required. */
  private fighterDeps() {
    if (!this.entityLabels)
      throw new Error(
        'The Fighters of a rules change cannot be named: the label reader is not wired.',
      );
    return { supabase: this.supabase, labels: this.entityLabels, logger: this.logger };
  }

  /** What an audited write needs from this service. */
  private auditedDeps() {
    return {
      db: this.supabase.service,
      rulesHash: this.rulesHash(),
      snapshotPlacings: (id: string) => this.snapshotPlacings(id),
      logger: this.logger,
    };
  }

  /**
   * Put the rules fingerprint into a save's update when the save changes what it covers, a button's
   * value (not covered, but a fresh look at the rules), or the card pin (revision 9 fold 1). A save
   * of a drifted Tournament that changes none of them keeps its old hash, and its banner. A
   * fingerprint that cannot be computed is left out, with a warning: the banner is the trace.
   */
  private async hashIntoSave(
    read: Record<string, unknown>,
    updates: Record<string, unknown>,
    penaltyChanged: boolean,
  ): Promise<void> {
    const candidate = JSON.parse(JSON.stringify({ ...read, ...updates })) as Record<
      string,
      unknown
    >;
    const id = String(read['id']);
    const hashOf = async (row: Record<string, unknown>, what: string): Promise<string | null> => {
      try {
        return await this.rulesHash().contentHashOf(row as unknown as TournamentHashRow);
      } catch (err) {
        this.logger.warn(`The rules fingerprint of Tournament ${id} ${what}: ${String(err)}`);
        return null;
      }
    };
    const [now, was] = await Promise.all([
      hashOf(candidate, 'was not computed for its save'),
      hashOf(read, 'as stored was not computed; the save writes its own'),
    ]);
    if (now === null) return;
    // A read side that cannot be hashed (a broken stored config) and a save that repairs it: written.
    // A read blip there writes the save's correct hash too, and clears a drift banner; accepted.
    const buttons = (row: Record<string, unknown>) =>
      stableStringify(buttonValuesOf(row['scoring_config_json'] as Record<string, unknown> | null));
    const buttonsMoved = buttons(read) !== buttons(candidate);
    if (was !== now || buttonsMoved || penaltyChanged) updates['ruleset_content_hash'] = now;
  }

  /**
   * The save's one write. A save that changes a rules column's value is written only on the row it
   * read (`updated_at`): a change landing in between (a ceremony, another organiser's save) makes it
   * 409 `rules_changed_since_read` instead of being overwritten. Any other save writes as before.
   *
   * A save that changes the format is written only on a row not completed (ruling 77): the last bout
   * can end the Tournament between the read and the write. Then it writes nothing, and answers the
   * same 409 `tournament_completed` as a save that read it completed, before any other answer.
   */
  private async writeTournamentSave(
    read: Record<string, unknown>,
    updates: Record<string, unknown>,
    formatChanged = false,
  ): Promise<Record<string, unknown>> {
    const conditional = changesRulesColumn(read, updates);
    let query = this.supabase.service.from('tournaments').update(updates).eq('id', read['id']);
    if (conditional) query = query.eq('updated_at', read['updated_at']);
    if (formatChanged) query = query.neq('status', 'completed');
    const { data, error } = await query.select('*').maybeSingle();
    if (error) {
      throw (
        entrantKindRefusal(error) ??
        armouryWriteRefusal(error) ??
        databaseFailed('the write of tournaments', error)
      );
    }
    if (data) return data as Record<string, unknown>;
    if (formatChanged && (await this.isCompleted(String(read['id'])))) throw tournamentCompleted();
    if (conditional) {
      throw new ConflictException({
        code: RULES_CHANGE_CODES.changedSinceRead,
        message:
          'The rules of this tournament changed since you opened them. Reload and check them.',
      });
    }
    throw new NotFoundException(`Tournament ${String(read['id'])} not found`);
  }

  private async isCompleted(tournamentId: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, status')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    return (data as { status?: string } | null)?.status === 'completed';
  }

  /**
   * A format save may end the Tournament (ruling 81): "Pools, then bracket" changed to "Pools only"
   * with the Pools over ends it, its places appear, and "results published" goes out, as after a
   * last bout. Then the race the save's guard cannot see: an auto-finish that read the old format
   * and wrote its end after the save's guard. A completed Tournament runs again unless the new
   * format's last part is over. Logged on failure, never failing the save already written.
   */
  private async settleAfterFormatSave(tournamentId: string): Promise<void> {
    try {
      await this.tournamentCompletion?.settleAfterBout(tournamentId);
      await this.tournamentCompletion?.reopenUnlessOver(tournamentId);
    } catch (err) {
      this.logger.warn(
        `Tournament completion after a format save of ${tournamentId} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * "Customise this format": fork the built-in TF v1 this tournament points at
   * into a PRIVATE, org-owned coded ruleset, then re-point the tournament to it.
   *
   * The fork reuses the built-in's coded algorithm (base_code) with the
   * tournament's CURRENT config captured as its tf_config, so re-pointing is
   * byte-identical scoring — ruleset_config and scoring_config_json are left
   * untouched. What changes is ownership: the format is now the org's to edit,
   * so the locked winBonus/target controls unlock. No results guard is needed
   * because the operation does not change any score.
   */
  async forkCodedRulesetForTournament(tournamentId: string, userId: string) {
    const { data: current, error: readError } = await this.supabase.service
      .from('tournaments')
      .select('*')
      .eq('id', tournamentId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of tournaments', readError);
    if (!current) throw new NotFoundException(`Tournament ${tournamentId} not found`);

    const row = current as Record<string, unknown>;
    const event = await this.getEventById(row['event_id'] as string);
    const orgId = (event as { organization_id: string }).organization_id;
    await this.orgs.assertOrgRole(orgId, userId, 'admin');

    const code = (row['ruleset_code'] as string | null) ?? 'TF_v1';
    const version = normalizeRulesetVersion((row['ruleset_version'] as string | null) ?? '1');
    if (!isSystemRuleset(this.registry, code, version)) {
      throw new BadRequestException(
        'Only a built-in format can be customised this way. This tournament already uses a custom ruleset — edit it directly.',
      );
    }
    refuseNonTfBase(code);

    const { tfConfig, swapRuleLeftOut, duelsLeftOut } = forkSettingsOf(row['ruleset_config']);
    const fork = await this.createCodedFork(tfConfig, code, version, orgId, userId);
    // Re-point only the pointer. Scoring is byte-identical (same engine, same
    // config), so ruleset_config and scoring_config_json are left untouched. A
    // failed re-point leaves an unreferenced private fork — harmless.
    const updated = await this.repointTournamentToRuleset(
      tournamentId,
      String(fork['code']),
      '1.0.0',
    );
    await this.writeForkAudit(userId, tournamentId, {
      orgId,
      fromCode: code,
      fromVersion: version,
      toCode: fork['code'],
      forkId: fork['id'],
      ...(swapRuleLeftOut ? { swapRuleLeftOut } : {}),
      ...(duelsLeftOut ? { duelsLeftOut } : {}),
    });
    // The bouts not yet started point at the fork too: the organisation edits
    // the fork from here on, and a bout left on the built-in would not follow.
    // After the audit: a restamp that fails must not leave a fork nobody logged.
    await restampUnstartedMatches(this.supabase.service, tournamentId);
    return { ruleset: fork, tournament: updated };
  }

  /**
   * Build and insert the private coded fork of a Tournament: its settings as the
   * fork's tf_config (`forkSettingsOf`) and its pair's grammar as columns.
   */
  private async createCodedFork(
    tfConfig: Record<string, unknown>,
    code: string,
    version: string,
    orgId: string,
    userId: string,
  ): Promise<Record<string, unknown>> {
    const grammar = await resolveRulesetGrammar(this.supabase, this.registry, code, version);
    const forkCode = `custom_${code.toLowerCase()}_fork_${Date.now().toString(36)}`;
    const forkRow = buildCodedForkRow({
      code: forkCode,
      baseCode: code,
      baseVersion: version,
      name: `${await this.systemRulesetName(code)} (customised)`,
      ownerOrganizationId: orgId,
      actorUserId: userId,
      tfConfig,
      grammar,
    });
    const { data: fork, error } = await this.supabase.service
      .from('custom_rulesets')
      .insert(forkRow)
      .select('*')
      .single();
    if (error || !fork) {
      if (isUniqueViolation(error))
        throw new ConflictException(`Ruleset code "${forkCode}" already exists`);
      throw databaseFailed('the write of custom_rulesets', error ?? {});
    }
    return fork as Record<string, unknown>;
  }

  /** Freezes the version of the pair a move just wrote (`freezeRulesetVersion`). */
  private freezePairOf(row: Record<string, unknown>): Promise<void> {
    return freezeRulesetVersion(
      this.supabase,
      String(row['ruleset_code']),
      String(row['ruleset_version']),
    );
  }

  /** Re-point a tournament to a (code, version) without touching its config. */
  private async repointTournamentToRuleset(
    tournamentId: string,
    code: string,
    version: string,
  ): Promise<Record<string, unknown>> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .update({
        ruleset_code: code,
        ruleset_version: version,
        updated_at: new Date().toISOString(),
      })
      .eq('id', tournamentId)
      .select('*')
      .single();
    if (error || !data) throw databaseFailed('the write of tournaments', error ?? {});
    return data as Record<string, unknown>;
  }

  /** Display name of a built-in ruleset's mirror row, for naming its fork. */
  private async systemRulesetName(code: string): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('custom_rulesets')
      .select('name')
      .eq('code', code)
      .eq('is_system', true)
      .maybeSingle();
    if (error) throw databaseFailed('the read of custom_rulesets', error);
    return (data as { name: string } | null)?.name ?? code;
  }

  /**
   * Best-effort append to audit_log; a fork must not fail because logging did. A write that fails
   * is logged with the Tournament and the payload: the audit is the only trace of a swap rule the
   * fork left out (`swapRuleLeftOut`).
   */
  private async writeForkAudit(
    actorUserId: string,
    tournamentId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const notWritten = (reason: string) =>
      this.logger.warn(
        `The fork audit of Tournament ${tournamentId} was not written (${reason}): ${JSON.stringify(payload)}`,
      );
    try {
      const { error } = await insertAuditLog(this.supabase.service, {
        actorUserId: actorUserId === 'unknown' ? null : actorUserId,
        action: 'tournament.ruleset.fork',
        entityType: 'tournament',
        entityId: tournamentId,
        payload,
      });
      if (error) notWritten(databaseReason(error));
    } catch {
      notWritten('the write threw');
    }
  }

  /**
   * Mid-event ruleset RE-PIN: the audited path for changing a tournament's
   * ruleset after results exist (the ordinary PATCH is blocked once matches are
   * scored). Org-owner or platform super-admin only; a completed or archived
   * tournament is refused (`rules_change_closed`). The screen sends the rules it
   * read (`expected`: 409 when they moved since) and the Tournament's name typed
   * (`confirm`). One write (`writeAuditedRules`) records from->to, the per-bucket
   * diff, every changed setting, the justification and the placings, which the
   * public event page discloses.
   */
  async repinTournamentRuleset(
    tournamentId: string,
    dto: RepinTournamentRulesetDto,
    userId: string,
  ) {
    const { row, event } = await this.readForRepin(tournamentId, userId);
    assertReadAsExpected(row, dto.expected);
    assertConfirmedName(dto.confirm, row);
    const move = await this.rulesetMoveOf(row, dto, event, userId);
    if (move.toCode === move.fromCode && move.toVersion === move.fromVersion) {
      throw new BadRequestException({
        code: RULES_CHANGE_CODES.unchanged,
        message: 'The tournament already uses this ruleset.',
      });
    }
    const { next, diff, changes } = await this.planRulesetMove(row, move);
    const tournament = await writeAuditedRules(this.auditedDeps(), {
      kind: 'ruleset',
      read: row,
      next,
      actorUserId: userId,
      justification: dto.justification,
      diff,
      changes,
    });
    await this.freezePairOf({ ruleset_code: move.toCode, ruleset_version: move.toVersion });
    return {
      tournament,
      rulesetChange: { fromCode: move.fromCode, toCode: move.toCode, diff, changes },
    };
  }

  /**
   * Read-only preview of what a re-pin to (rulesetCode, rulesetVersion) WOULD
   * change — the lamps and every changed setting, planned by the SAME move as
   * {@link repinTournamentRuleset} minus every mutation, so the ceremony shows
   * what the record will hold BEFORE the organiser confirms. Same
   * owner/super-admin gate, the same refusal of a completed or archived
   * tournament, and the same reject-unresolvable-target guard, so a bogus diff
   * or a change that cannot happen is never previewed.
   */
  async previewRepinBucketDiff(
    tournamentId: string,
    dto: { rulesetCode: string; rulesetVersion?: string },
    userId: string,
  ): Promise<{ fromCode: string; toCode: string; diff: BucketDiff; changes: RulesChange[] }> {
    const { row, event } = await this.readForRepin(tournamentId, userId);
    const move = await this.rulesetMoveOf(row, dto, event, userId);
    const { diff, changes } = await this.planRulesetMove(row, move);
    return { fromCode: move.fromCode, toCode: move.toCode, diff, changes };
  }

  /**
   * The Tournament a re-pin or its preview reads, every column, once the caller may re-pin it and
   * its rules are still open (`rules_change_closed` after the owner check, before anything else).
   */
  private async readForRepin(
    tournamentId: string,
    userId: string,
  ): Promise<{ row: Record<string, unknown>; event: unknown }> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('*')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const row = data as Record<string, unknown>;
    const event = await this.getEventById(row['event_id'] as string);
    await this.assertOwnerOrSuperAdmin(
      (event as { organization_id: string }).organization_id,
      userId,
    );
    assertRulesOpen(row, event as Record<string, unknown>);
    return { row, event };
  }

  /**
   * The pair a re-pin moves from and to. A target that will NOT resolve for
   * scoring is refused here, before any mutation (`usableRulesetVersion`): a
   * re-pin onto a typo code would commit, and every standings read would 400 —
   * a live tournament bricked behind a 200.
   */
  private async rulesetMoveOf(
    row: Record<string, unknown>,
    dto: { rulesetCode: string; rulesetVersion?: string },
    event: unknown,
    userId: string,
  ): Promise<RulesetPairMove> {
    const toVersion = await this.usableRulesetVersion(
      dto.rulesetCode,
      dto.rulesetVersion,
      event,
      userId,
    );
    const from = pairOf(row);
    return {
      fromCode: from.code,
      fromVersion: from.version,
      toCode: dto.rulesetCode,
      toVersion,
    };
  }

  /**
   * What a re-pin writes, its lamps and every changed setting: the re-pin and
   * its preview plan the SAME move (`nextOfMove`), so the preview lists what the
   * record holds. Every change is `locked`: a re-pin is always audited.
   */
  private async planRulesetMove(
    row: Record<string, unknown>,
    move: RulesetPairMove,
  ): Promise<{ next: NextRules; diff: BucketDiff; changes: RulesChange[] }> {
    const after = await nextOfMove(this.rulesDeps(), {
      ...move,
      storedSettings: row['ruleset_config'],
      storedScoring: row['scoring_config_json'],
      entrant: storedKind(row['entrant_kind']),
    });
    const next: NextRules = {
      rulesetCode: move.toCode,
      rulesetVersion: move.toVersion,
      rulesetConfig: after.rulesetConfig,
      scoringConfig: after.seededScoring ?? row['scoring_config_json'],
      // A move of the pair keeps the Tournament's forfeit changes as stored, raw (0246).
      forfeitRules: (row['forfeit_rules'] as ForfeitChanges | null | undefined) ?? null,
    };
    const fromConfig = (row['ruleset_config'] as Record<string, unknown>) ?? {};
    const diff = await this.computeRulesetBucketDiff(
      { code: move.fromCode, version: move.fromVersion, config: fromConfig },
      { code: move.toCode, version: move.toVersion, config: after.rulesetConfig },
    );
    const changes = await scoringChangesOf(this.rulesHash(), row, appliedRow(row, next));
    return { next, diff, changes: changes.map((change) => ({ ...change, locked: true })) };
  }

  /**
   * Whether a move of a Tournament's pair keeps its match rules, by the rule the save writes by
   * (`moveKeepsRules`). Claude's settings draft says it before the save (`rulesReset`).
   */
  moveKeepsRules(fromCode: string, toCode: string, toVersion: string): boolean {
    return moveKeepsRules(this.registry, { fromCode, toCode, toVersion });
  }

  /** What the move of a pair reads: the database and the built-in rulesets. */
  private rulesDeps() {
    return { supabase: this.supabase, registry: this.registry };
  }

  /**
   * The rules fingerprint, which a rules comparison cannot go without: its
   * absence is the server's wiring fault, never the caller's.
   */
  private rulesHash(): RulesetHashService {
    if (!this.rulesetHash)
      throw new Error('Rules fingerprint unavailable; cannot compare the rules.');
    return this.rulesetHash;
  }

  /**
   * The version a Tournament is pinned at, or a refusal before anything is
   * written. The four doors that set a Tournament's pair from a request
   * (create, the PATCH that swaps it, the re-pin and its preview) ask this one
   * owner. The PATCH asks on a change only: a pair re-sent unchanged is not
   * asked again; the re-pin asks before it refuses an unchanged pair. The
   * pair is copied onto its bouts, and the scorer refuses a pair that does not
   * resolve rather than scoring with TF_v1. A version named is kept, "1" read
   * as 1.0.0; none named is a built-in's latest, or a club ruleset's current
   * one (ruling "No version named"). A built-in is answered by the registry
   * with no read. A club pair must be one the picker offers the Event's
   * organisation (`offeredVersion`): its own or a shared ruleset that
   * resolves, a platform draft as `draftsOfferedTo` says. Another club's
   * private ruleset is refused in the same words as an unknown one, so the
   * answer says nothing of what exists. A checker missing is the server's
   * wiring fault, never the caller's. Claude's draft of a Tournament asks it
   * before it saves the draft (MCP slice 4b), so Apply does not refuse it later.
   */
  async usableRulesetVersion(
    code: string,
    named: string | undefined,
    event: unknown,
    userId: string,
  ): Promise<string> {
    const version = named ? normalizeRulesetVersion(named) : this.registry.latestVersionOf(code);
    if (version && isSystemRuleset(this.registry, code, version)) return version;
    if (!this.selectableRulesets) {
      throw new Error('Ruleset picker unavailable; cannot check the ruleset.');
    }
    const { organization_id } = event as { organization_id: string };
    const withDrafts = await this.selectableRulesets.draftsOfferedTo(userId);
    const offered = await this.selectableRulesets.offeredVersion(organization_id, code, version, {
      withDrafts,
    });
    if (!offered) {
      const pair = version ? `${code} ${version}` : code;
      throw new BadRequestException(`The selected ruleset (${pair}) does not exist.`);
    }
    return offered;
  }

  /** Re-pin authorization: platform super-admin, or the org's owner. */
  private async assertOwnerOrSuperAdmin(orgId: string, userId: string): Promise<void> {
    if (await this.isSuperAdmin(userId)) return;
    await this.orgs.assertOrgRole(orgId, userId, 'owner');
  }

  /**
   * `super_admin`-EXACT. Re-pinning rewrites how a live or completed
   * tournament's results are computed, overriding the org's own owner — a
   * data-integrity override, not moderation, so it stays in the reserve.
   */
  private async isSuperAdmin(userId: string): Promise<boolean> {
    return hasPlatformTier(this.supabase, userId, 'super_admin');
  }

  /**
   * Per-bucket diff (grammar / end-conditions / ranking) of the NEW ruleset vs
   * the OLD — COMPUTED from each side's grammar + config, never self-declared.
   *
   * The config comes from the CALLER here (the tournament's own stored config on
   * the from-side, the target's freshly resolved defaults on the to-side), which
   * is why this projects the pair itself instead of calling `bucketInputsForCode`
   * — a re-pin compares what the tournament actually runs, not what its ruleset
   * would default to. The projection is otherwise the shared one, so a re-pin's
   * lamps and a ruleset list's lamps stay the same computation.
   */
  private async computeRulesetBucketDiff(
    from: { code: string; version: string; config: Record<string, unknown> },
    to: { code: string; version: string; config: Record<string, unknown> },
  ): Promise<BucketDiff> {
    const [fromInputs, toInputs] = await Promise.all([
      this.projectPinnedBuckets(from),
      this.projectPinnedBuckets(to),
    ]);
    return diffRulesetBuckets(fromInputs, toInputs);
  }

  /** One side of a re-pin diff: the ruleset's resolved grammar carrying the
   *  config the tournament actually runs with, and the formula a club ruleset ranks by. */
  private async projectPinnedBuckets(pin: {
    code: string;
    version: string;
    config: Record<string, unknown>;
  }): Promise<RulesetBucketInputs> {
    const [grammar, structure] = await Promise.all([
      resolveRulesetGrammar(this.supabase, this.registry, pin.code, pin.version),
      scoringStructureOf(this.supabase, this.registry, pin.code, pin.version),
    ]);
    return projectRulesetBuckets({
      targets: grammar.targets,
      has_afterblow: grammar.hasAfterblow,
      afterblow_valuation: grammar.afterblowValuation,
      afterblow_fixed_value: grammar.afterblowFixedValue,
      tf_config: pin.config,
      ...(structure.kind === 'formula' ? { formula: structure } : {}),
    });
  }

  /**
   * Materialise the overall standings (placings + scores) so the audit's
   * before/after survives later match edits. A tournament that cannot yet
   * produce standings records an empty snapshot rather than failing the re-pin.
   * Each row is named by its entrant (`entrantId`): a Registration, or a team in a team
   * Tournament's Pools. Every drawn pool round is taken, each row with its `round` (0313).
   */
  private async snapshotPlacings(tournamentId: string): Promise<Array<Record<string, unknown>>> {
    const standings = this.poolStandings;
    if (!standings) {
      throw new BadRequestException('Standings service unavailable; cannot audit a re-pin.');
    }
    try {
      const rounds = (await poolPhasesOf(this.supabase.service, tournamentId)).filter(isDrawn);
      const tables = await Promise.all(
        rounds.map(async ({ round }) => {
          const table = await standings.getPoolStandings(tournamentId, 'overall', round);
          const rows = 'rows' in table ? table.rows : [];
          return rows.map((r) => ({
            round,
            rank: r.rank,
            entrantId: r.entrantId,
            displayName: r.displayName,
            stats: r.stats,
          }));
        }),
      );
      return tables.flat();
    } catch {
      return [];
    }
  }

  async deleteTournament(tournamentId: string, userId: string) {
    const { data: row, error: fetchErr } = await this.supabase.service
      .from('tournaments')
      .select('event_id, status')
      .eq('id', tournamentId)
      .maybeSingle();
    if (fetchErr) throw databaseFailed('the read of tournaments', fetchErr);
    if (!row) throw new NotFoundException(`Tournament ${tournamentId} not found`);

    // The admin bar first: a caller who is not an admin learns nothing of the Tournament's state.
    const event = await this.getEventById((row as { event_id: string }).event_id);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );
    // Past planning, or a bout with a recorded result: the one predicate, which Claude's delete
    // draft asks too (`tournament-delete-rules.ts`).
    const status = (row as { status: string }).status;
    const rule = await tournamentDeleteRefusal(this.supabase.service, { id: tournamentId, status });
    if (rule) throw tournamentDeleteForbidden(rule);

    // One delete, from a planning status only: a Tournament started since the rule was asked is
    // not deleted, and is refused by the same rule. The cascade takes the bouts and registrations
    // whatever order its triggers fire in (0237). THE RACE, named and open: a bout that STARTS
    // between `hasRecordedResults` and this delete is deleted with its exchanges; closing it needs
    // a trigger or a database function that asks both in the delete's own statement.
    const { data: deleted, error } = await this.supabase.service
      .from('tournaments')
      .delete()
      .eq('id', tournamentId)
      .in('status', [...PLANNING_STATUSES])
      .select('id');
    if (error) throw databaseFailed('the write of tournaments', error);
    if ((deleted ?? []).length === 0) throw tournamentDeleteForbidden('tournament_started');
    return { id: tournamentId };
  }

  /**
   * Refuse a hard delete when any match in the given tournaments has a recorded result
   * (`hasRecordedResults`).
   */
  private async assertNoRecordedResults(tournamentIds: string[], message: string): Promise<void> {
    if (await hasRecordedResults(this.supabase.service, tournamentIds)) {
      throw new ForbiddenException(message);
    }
  }

  async publishTournament(tournamentId: string, userId: string) {
    return this.setTournamentStatus(tournamentId, 'published', userId);
  }

  async unpublishTournament(tournamentId: string, userId: string) {
    return this.setTournamentStatus(tournamentId, 'draft', userId);
  }

  /**
   * The Tournament's Publish and Unpublish (ruling 1059.7): only from the status the switch allows
   * (`event-status-switch.ts`), else 409 `tournament_status_changed`, and nothing is written. A
   * failed read throws: it is not "no such Tournament".
   */
  private async setTournamentStatus(tournamentId: string, to: StatusSwitch['to'], userId: string) {
    const { data: row, error: readError } = await this.supabase.service
      .from('tournaments')
      .select('id, event_id, status')
      .eq('id', tournamentId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of tournaments', readError);
    if (!row) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const before = row as { id: string; event_id: string; status: string };
    const event = await this.getEventById(before.event_id);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );
    const move = statusSwitch('tournaments', before.status, to);
    const updates = { status: to, updated_at: new Date().toISOString() };
    const data = await writeStatusSwitch(this.supabase.service, move, tournamentId, updates);
    await this.afterTournamentStatus(before, to);
    return data;
  }

  async uploadLogo(
    eventId: string,
    userId: string,
    file: EventLogoUpload,
  ): Promise<{ url: string }> {
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );

    const url = await storeEventImage(this.supabase.service.storage, `events/${eventId}`, file);

    const { error: updateError } = await this.supabase.service
      .from('events')
      .update({ logo_url: url, updated_at: new Date().toISOString() })
      .eq('id', eventId);
    if (updateError) throw databaseFailed('the write of events', updateError);

    return { url };
  }

  /**
   * Upload a per-event hero image. Mirrors `uploadLogo` but the
   * destination column is `themes.hero_image_url` (not
   * `events.hero_image_url` — that column was dropped in migration
   * 0086 as part of the public-redesign theme scope-down).
   *
   * Storage path uses a `hero-` prefix so it sits next to the
   * event's logo under the same `events/<id>/` folder without
   * clobbering it.
   */
  async uploadHero(
    eventId: string,
    userId: string,
    file: EventLogoUpload,
  ): Promise<{ url: string }> {
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );

    const url = await storeEventImage(
      this.supabase.service.storage,
      `events/${eventId}`,
      file,
      'hero',
    );

    // An Event has one theme (0363): made on the first save, changed after.
    const { error } = await this.supabase.service
      .from('themes')
      .upsert({ event_id: eventId, hero_image_url: url }, { onConflict: 'event_id' });
    if (error) throw databaseFailed('the write of themes', error);

    return { url };
  }

  /**
   * Upload a per-tournament logo. Mirrors `uploadLogo` for events: same
   * 10 MB cap, PNG/JPEG/WebP only, shared `event-assets` bucket. Storage
   * path is `tournaments/{tournamentId}/logo-{ts}-{safeBase}.{ext}` so
   * each upload bypasses the public CDN cache, and we write the URL back
   * to `tournaments.logo_url` directly (no separate themes table —
   * matches the org pattern).
   */
  async uploadTournamentLogo(
    tournamentId: string,
    userId: string,
    file: EventLogoUpload,
  ): Promise<{ url: string }> {
    const { data: row, error: readError } = await this.supabase.service
      .from('tournaments')
      .select('event_id')
      .eq('id', tournamentId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of tournaments', readError);
    if (!row) throw new NotFoundException(`Tournament ${tournamentId} not found`);

    const event = await this.getEventById((row as { event_id: string }).event_id);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );

    const url = await storeEventImage(
      this.supabase.service.storage,
      `tournaments/${tournamentId}`,
      file,
    );

    const { error: updateError } = await this.supabase.service
      .from('tournaments')
      .update({ logo_url: url, updated_at: new Date().toISOString() })
      .eq('id', tournamentId);
    if (updateError) throw databaseFailed('the write of tournaments', updateError);

    return { url };
  }

  // ── Private helpers ──────────────────────────────────────────────────────────

  private async getEventById(eventId: string) {
    const { data, error } = await this.supabase.service
      .from('events')
      .select(
        'id, organization_id, status, name, slug, start_date, end_date, city, country, logo_url, created_by_user_id, event_kind',
      )
      .eq('id', eventId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException(`Event ${eventId} not found`);
    return data;
  }

  /**
   * Assert the caller is at least an org admin for a tournament's org. Shared
   * by the ruleset-drift read + acknowledge endpoints.
   */
  private async assertTournamentAdmin(tournamentId: string, userId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('event_id')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    const event = await this.getEventById((data as { event_id: string }).event_id);
    await this.orgs.assertOrgRole(
      (event as { organization_id: string }).organization_id,
      userId,
      'admin',
    );
  }

  /**
   * Read-only ruleset-drift check powering the organizer settings banner.
   * `drifted` is true when the tournament's effective (scoring, penalty)
   * behaviour changed since its content hash was last stamped — realistically a
   * super-admin editing the never-frozen built-in penalty ruleset. A hash-
   * compute failure is reported as not-drifted so an out-of-domain stored config
   * never 500s the settings page.
   */
  async getTournamentRulesetDrift(
    tournamentId: string,
    userId: string,
  ): Promise<{ drifted: boolean }> {
    await this.assertTournamentAdmin(tournamentId, userId);
    if (!this.rulesetHash) return { drifted: false };
    try {
      const { stored, current } = await this.rulesetHash.describeTournamentDrift(tournamentId);
      // A never-stamped tournament (stored == null — a legacy row, or one whose
      // best-effort stamp failed) has no baseline to drift FROM: report it as
      // not-drifted rather than flagging a change that never happened.
      return { drifted: stored != null && stored !== current };
    } catch {
      return { drifted: false };
    }
  }

  /**
   * Acknowledge ruleset drift: recompute + persist the tournament's content hash
   * so the stored fingerprint matches current effective behaviour, clearing the
   * banner. The organizer accepts the out-of-band change (e.g. an updated
   * built-in penalty) as applying to this tournament.
   */
  async acknowledgeTournamentRulesetDrift(
    tournamentId: string,
    userId: string,
  ): Promise<{ drifted: boolean }> {
    await this.assertTournamentAdmin(tournamentId, userId);
    // The write that throws: this door's answer is the hash, so a write that failed is an error.
    await this.rulesetHash?.writeTournamentContentHash(tournamentId);
    // The bouts not yet started take the new hash too, as at every other door
    // that changes it: a bout left behind recorded rules it will not be fought under.
    await restampUnstartedMatches(this.supabase.service, tournamentId);
    return { drifted: false };
  }
}
