import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  assignRefereesWithPools,
  type AssignmentResult,
  type RefereeAssignment,
  type RefereeCandidate,
  type RefereePoolSlot,
  type RefereeRole,
} from '@myclash/rulesets/scheduling';
import {
  FINE,
  boutsOnDay,
  checkAssignments,
  checkReferee,
  markConfirmed,
  mergeVerdicts,
  parseStoredReasons,
  type RefereeCommitment,
  type RefereeReason,
  type RefereeReasonCode,
  type RefereeSwitches,
  type RefereeTarget,
  type RefereeVerdict,
  type StoredRefereeReason,
} from '@myclash/rulesets/scheduling/referee-checker';
import { DEFAULT_EVENT_TIMEZONE, zonedDay } from '@myclash/time';
import type { AssignmentBoardMember } from '@myclash/types/pool-standings';
import type { Arrival } from './clashing-duties';
import { firstClash, type BoardDuty, type ClashPlan } from './next-clash';
import { priorAssignmentsFromRows } from './prior-assignments';
import {
  availabilityOf,
  loadDeclaredAvailability,
  type DeclaredAvailability,
} from './referee-availability';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { sideLabel, type TeamEmbed } from '../matches/side-label';
import {
  detectConcurrencyShortage,
  formatRoundCode,
  type CapacityWarning,
  type WorkshopInstructorBusyResult,
} from '@myclash/types';
import {
  assignmentTarget,
  boardClock,
  boutTarget,
  buildCommitments,
  dutyOn,
  slatePools,
  switchesOf,
  unitIndex,
  unitTarget,
} from './event-commitments';
import { unitLabel } from './block-commitments';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import { READ_PAGE, inListChunks } from '../../common/postgrest-in-list';
import { inBracketOrder } from './bracket-board-order';
import { type PageAnswer, PageReadFailed } from '../../common/read-every-row-by-id';
import {
  readEveryRowInChunks,
  readEveryRowOfListOrFault,
} from '../../common/read-every-row-in-chunks';
import { loadInstructorIds, loadWorkshopSessions } from './workshop-sessions';
import { instructorBusy } from './instructor-busy';
import {
  crewBouts,
  everyBoutStarted,
  holdsWholeUnit,
  isOnVoidedBout,
  type CrewBouts,
} from './crew-bouts';
import { assertRefereeBoardUnlocked, refereeBoardLocked } from './referee-lock';
import {
  refereeDutyStarted,
  refereeInOtherPlace,
  refereeNoBout,
  refereePoolChanged,
  takeOffReferees,
  writeRefereeRole,
  type TakenOff,
} from './referee-role-writes';
import {
  boutsOfUnit,
  boutsToFill,
  crewByBout,
  otherPlacesOf,
  otherRolesHeld,
  placesOf,
  rowsOfPlace,
  type BoutCrew,
  type OtherPlaces,
  type PlaceHolder,
} from './unit-places';
import { qualifiedCandidate, refuseUnlessFine } from './write-verdict';
import { SupabaseService } from '../supabase/supabase.service';
import { SettingsService } from './settings.service';
import { StaffingService, type ResolvedConfig, type ResolvedSlot } from './staffing.service';
import {
  groupSwissMatchesIntoUnits,
  registrationIdsByRound,
  type SwissBoardUnit,
  type SwissUnitMatch,
  type SwissUnitRound,
} from './swiss-board-units';
import { finishBoardUnits, lengthInputsOf, type DraftBoardUnit } from './board-unit-ends';
import { flagUncheckedUnits, teamFightersOf, teamIdsOf } from './team-fighters';
import { teamRostersOf } from '../teams/team-roster-read';
import { databaseFailed } from '../../common/database-failed';
import type { PoolTier } from '@myclash/types/tournament-format';

/**
 * Empty engine result. Passed to `buildBoard()` whenever we want a
 * persisted-only view — the per-slot merge falls back to `persisted`
 * when `previewAssignment` is missing, so a fully-empty preview
 * yields a board with no proposed chips at all.
 */
const EMPTY_PREVIEW: AssignmentResult = {
  assignments: [],
  missing: [],
};

/**
 * `role` here is a `referee_skills.id` string — used to be the legacy
 * `RefereeRole` enum, loosened in R2 of the staffing overhaul so the
 * board can carry custom skills introduced via the Staffing tab.
 *
 * Post-0063: `personId` is the canonical identity (= global_persons.id).
 * `userId` is a derived display value (the auth UUID from
 * global_persons.claimed_by_user_id, or null if unclaimed) so frontends can
 * still show "this referee's auth email" — but it is never used for keying.
 */
export interface AssignmentBoardCandidate {
  personId: string;
  userId: string | null;
  displayName: string;
  clubLabel: string | null;
  qualifications: Array<{ role: string; rating: number | null }>;
}

export interface AssignmentBoardPool {
  id: string;
  name: string;
  tournamentId: string;
  tournamentName: string;
  liceId: string | null;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  /**
   * R4: phase-type kind. 'pool' for real pools (the pre-R4 default);
   * 'bracket' / 'finals' for individual bracket matches modelled as
   * single-match pools; 'swiss' for one (round × piste) unit. The frontend
   * groups by this field to split assignment tables into
   * Pool / Swiss / Bracket / Finals sub-sections.
   */
  kind?: 'pool' | 'swiss' | 'bracket' | 'finals';
  /**
   * The match ids this synthetic unit wraps, for every non-'pool' kind. Used
   * by manual assignments to record `scope_type='match'` instead of
   * `scope_type='pool'` — one row per id.
   *
   * A bracket/finals unit carries exactly one; a Swiss unit carries every bout
   * of its round on its piste. It was a single `matchId` until Swiss, so any
   * `=== pool.matchId` comparison is now a membership test.
   */
  matchIds?: string[];
  /**
   * Bracket-only metadata so the frontend can render readable round
   * labels ('Quarter-final #2') instead of the raw 'R{N}P{M}' string.
   * All three undefined for pool-kind rows. Computed once in
   * loadBracketAsPools from already-fetched bracket_slot info.
   */
  bracketRound?: number;
  bracketPosition?: number;
  bracketMaxRound?: number;
  /** Swiss-only: the round this unit belongs to. Undefined for other kinds. */
  swissRound?: number;
  /**
   * A real Pool's pool round (0313): its span ends with its own round's Pools bar
   * (`poolBarKey`). Undefined for other kinds.
   */
  poolRound?: number;
  /** That Pool's level in a round with levels (S2 part 3), null in any other. Undefined for other kinds. */
  poolTier?: PoolTier | null;
  /** Swiss-only: `swiss_rounds.id`, so the frontend can target the round's clear path. */
  swissRoundId?: string;
  /**
   * True on a unit that holds a team rule 8 cannot fully see (`uncheckedTeam`, ADR-016
   * 2026-11-13): a Pool with such a team on a seat, a bracket bout with one on a side. Such a
   * team has a Slot with no name, or a member with no Global Person. The screens that assign
   * referees say so. Absent on every other unit, a fully named and linked team's included.
   */
  uncheckedFighters?: true;
  /**
   * Each `personId` is resolved to `persons.global_person_id` (the same id-space the referee
   * candidate side uses, sourced from `event_referees`). Projecting the event-scoped `persons.id`
   * here would cross two unrelated UUID spaces and silently never match the candidates.
   */
  members: AssignmentBoardMember[];
  /** The unit's bouts a crew stands on, voided ones left out (`boutsOfUnit`). Set by `buildBoard`. */
  boutCount?: number;
  /**
   * Set by `buildBoard` when every live bout has started: the card offers no change, and an empty
   * place is no place to fill any more (ruling 1068). Absent otherwise.
   */
  everyBoutStarted?: true;
  /**
   * Swiss units only, set by `buildBoard`: who referees each live bout, for the Swiss page's list of
   * bouts, where one bout is corrected (ruling 1070). A Pool's are read by the Pools page.
   */
  boutCrews?: Array<
    Omit<BoutCrew, 'referees'> & {
      /** `refereeName`: blank for somebody off the referee list; the page words it. */
      referees: Array<BoutCrew['referees'][number] & { refereeName: string }>;
    }
  >;
  matches: Array<{
    id: string;
    scheduledAt: string | null;
    /** The bout's planned length from the Event's sheet or its own override (ADR-018). */
    durationMinutes: number;
    liceId: string | null;
    redRegistrationId: string | null;
    blueRegistrationId: string | null;
    /**
     * A team bout's two teams (ADR-022): each named member fights the whole bout (ruling 1106,
     * the board's team map). Absent on a Swiss bout: Swiss takes no team (ruling 1108).
     */
    redTeamId?: string | null;
    blueTeamId?: string | null;
    /**
     * The bout's status: a voided bout leaves its block's span (`block-commitments.ts`, call 19).
     * Every loader reads it.
     */
    status?: string;
    /**
     * A bracket bout's recorded winner and end reason, so the checker knows who is out of the
     * bracket (operator 2026-11-23): no winner is a draw, unless the bout ended as a double loss.
     * Absent on Pool and Swiss bouts.
     */
    winnerRegistrationId?: string | null;
    winnerTeamId?: string | null;
    endReason?: string | null;
  }>;
  /**
   * One entry per slot in the tournament's resolved `pool` config.
   * `role` is the primary skill id (= allowedSkillIds[0]) and is
   * retained for backwards compatibility with the legacy frontend;
   * new code should read `allowedSkillIds[]` and `slotIndex`.
   */
  roleSlots: Array<{
    slotIndex: number;
    displayName: string | null;
    allowedSkillIds: string[];
    role: string;
    assignment: {
      id: string;
      /** R6: claimed referees expose user_id; unclaimed expose person_id only. */
      userId: string | null;
      personId: string | null;
      displayName: string;
      status: string;
      autoAssigned: boolean;
      /**
       * True when the chip came from the auto-assign engine but is
       * not yet persisted — i.e. it lives only in the current
       * preview. Frontend renders these with a dashed "Proposed"
       * style so the operator can tell what's saved at a glance.
       */
      isProposal: boolean;
    } | null;
    /**
     * Everybody who holds the place, most bouts first, each with how many of the unit's bouts
     * (`boutCount`): one person on the whole unit, or several who share its bouts (ruling 1064).
     * Empty for an empty place and for a proposal. `assignment` is the first of them.
     */
    holders: Array<{ personId: string; displayName: string; bouts: number }>;
    /** How many of the unit's bouts somebody holds: fewer than `boutCount` is an incomplete place. */
    boutsHeld: number;
    /**
     * Who of `holders` leaves another place of the unit too when somebody takes this one, and in
     * which role taken (`otherPlacesOf`): the window says so before the choice. Absent: nobody.
     */
    alsoLeave?: Array<{ displayName: string; role: string; slotIndex: number }>;
    missingReasons: string[];
    candidates: PickerGroups;
    /**
     * Set when somebody holds the place on some of the bouts that wait and nobody on others: Assign
     * asks "the empty bouts" or "the whole" (ruling 1072). The candidates are judged on these bouts
     * alone, bout by bout; `candidates` above is the whole unit's verdict.
     */
    emptyBouts?: { count: number; candidates: PickerGroups };
  }>;
}

/** The candidates of one place, by the checker's verdict. */
export interface PickerGroups {
  recommended: PickerCandidate[];
  /** Discouraged (ADR-016): may be assigned after the organiser confirms. */
  warning: Array<PickerCandidate & { reasons: PickerReason[] }>;
  /** Impossible, or holding no skill this slot allows. */
  blocked: Array<PickerCandidate & { reasons: PickerReason[] }>;
}

/**
 * A candidate as the picker lists them for one slot, with their load on the slot's day:
 * the distinct bouts under their duties that day (ADR-019, the cap's own count). Null when
 * the slot has no time yet, so no day: a 0 there would be a false number.
 */
export type PickerCandidate = AssignmentBoardCandidate & { boutsThatDay: number | null };

/**
 * Why a candidate is amber or greyed out: a checker reason, no matching skill, or the role held
 * already on one of these bouts in another place (`OtherPlaces.has`; no rule of ADR-016).
 */
export interface PickerReason {
  code: RefereeReasonCode | 'missing_qualification' | 'other_place';
  /** The data name it clashes with; '' when there is none. */
  label: string;
}

/**
 * One existing duty the checker has something to say about (ADR-016 "later changes"):
 * red when Impossible, amber when Discouraged, and each reason the organiser already
 * confirmed over marked `confirmed` (ruling 135). A Swiss crew is one row per bout and
 * one entry here.
 */
export interface RefereeConflictEntry {
  /** The duty's first row. */
  assignmentId: string;
  personId: string;
  personName: string;
  unitId: string;
  /** The Tournament and the unit, as the board names it. */
  unitName: string;
  tournamentId: string;
  role: string;
  /** When the duty starts; null when it has no time. */
  start: string | null;
  level: RefereeVerdict['level'];
  reasons: RefereeReason[];
}

/**
 * The schedule board's slice of the referee board: the verdicts on the existing duties,
 * and the Discouraged switches, so an amber rule switched off reads as "not checked"
 * rather than as an all-clear. The Impossible rules have no switch (ADR-016).
 */
export interface RefereeCrewConflicts {
  conflicts: RefereeConflictEntry[];
  rules: RefereeSwitches;
  /** When the server computed these. The banner is the LAGGING half and says so. */
  asOf: string;
}

export interface AssignmentBoard {
  /** Deduped union of skill_ids used across every pool's slots. */
  roles: string[];
  pools: AssignmentBoardPool[];
  unscheduledPools: AssignmentBoardPool[];
  candidates: AssignmentBoardCandidate[];
  missingSlots: Array<{ poolId: string; poolName: string; role: string; reasons: string[] }>;
  locked: boolean;
  /** The checker's verdicts on the *current* assignments (ADR-016). */
  conflicts: RefereeConflictEntry[];
  /** Time windows where the parallel pools need more referee slots than there
   *  are free referees. */
  capacityWarnings: CapacityWarning[];
  /** Slots no qualified+available referee can fill (all blocked). */
  deadEndSlots: Array<{ poolId: string; poolName: string; role: string }>;
}

/**
 * The resolved slot list a unit of this kind draws its roles from. One owner:
 * this was a four-way ternary copy-pasted at four call sites, and a fifth kind
 * had to be added to all four or slots silently fell back to `pool`.
 */
export function slotsForKind(
  config: ResolvedConfig | undefined,
  kind: NonNullable<AssignmentBoardPool['kind']>,
): ResolvedSlot[] {
  return config?.[kind] ?? [];
}

/** A unit that stores its assignments as `scope_type='match'` rows. */
function isMatchScopedKind(kind: NonNullable<AssignmentBoardPool['kind']>): boolean {
  return kind !== 'pool';
}

/**
 * Project one Swiss (round × piste) unit into the board's pool shape.
 *
 * `members` is passed in rather than derived here: it is the FULL round's
 * competitors, across every piste, which only the caller can see.
 */
function toSwissBoardPool(
  unit: SwissBoardUnit,
  tournament: TournamentRow | undefined,
  members: AssignmentBoardPool['members'],
): DraftBoardUnit {
  return {
    id: unit.key,
    // `LSW-S3` — the unit is the whole round on this piste, so it carries no
    // single match number. Same helper the exports and the scoring pad use, so
    // every surface reads one code shape.
    name: formatRoundCode({
      weapon: tournament?.weapon ?? null,
      poolNumber: null,
      bracketRound: null,
      bracketSize: null,
      swissRound: unit.roundNumber,
      matchNumber: null,
    }),
    tournamentId: tournament?.id ?? '',
    tournamentName: tournament?.name ?? '',
    liceId: unit.liceId,
    kind: 'swiss',
    matchIds: unit.matches.map((m) => m.id),
    swissRound: unit.roundNumber,
    swissRoundId: unit.roundId,
    members,
    matches: unit.matches.map((m) => ({
      id: m.id,
      scheduledAt: m.scheduledAt,
      phaseId: m.phaseId,
      plannedDurationOverrideMinutes: m.plannedDurationOverrideMinutes,
      liceId: m.liceId,
      redRegistrationId: m.redRegistrationId,
      blueRegistrationId: m.blueRegistrationId,
      status: m.status,
    })),
    roleSlots: [],
  };
}

/** One `referee_assignments` INSERT row. Named so the pool-scoped and
 *  match-scoped branches of the fan-out share one type instead of unioning
 *  into `{}`. */
interface RefereeAssignmentInsert {
  event_id: string;
  person_id: string;
  scope_type: 'pool' | 'match';
  pool_id: string | null;
  match_id: string | null;
  lice_id: null;
  role: string;
  auto_assigned: boolean;
  status: string;
  /** The Discouraged reasons the organiser confirmed over (ADR-016); [] when none. */
  conflicts_jsonb: StoredRefereeReason[];
}

export interface ManualAssignmentDto {
  poolId: string;
  /** Must be one of the pool's resolved slot's `allowedSkillIds`. */
  role: string;
  /** The place of the unit (`roleSlots[].slotIndex`); absent: any that allows the role. */
  slotIndex?: number;
  /** Post-0063: the canonical referee identity (= global_persons.id). */
  personId: string;
  /** Go ahead over Discouraged reasons (ADR-016). Never overrides an Impossible one. */
  confirm?: boolean;
  /**
   * Whom the person replaces: every holder of the role when absent; those people only when named,
   * and nobody for an empty list (the second of two assessors).
   */
  replaces?: string[];
  /**
   * Only the bouts nobody holds in the place at `slotIndex`, and nobody is replaced (ruling 1072).
   * The server finds the bouts itself: a caller never lists them.
   */
  onlyEmptyBouts?: boolean;
}

/** One person on one role of a whole Pool; null clears it. */
export interface PoolRoleWrite {
  poolId: string;
  role: string;
  personId: string | null;
  confirm: boolean;
  /** As `ManualAssignmentDto.replaces`. */
  replaces?: readonly string[];
  /** The other roles of the place, which the people of `replaces` leave too (`otherRolesHeld`). */
  otherRoles?: readonly string[];
  /** The unit's other places: somebody who holds the role there on these bouts is refused. */
  others?: OtherPlaces;
  /** These bouts of the unit only: its empty ones, judged bout by bout. Absent: all of them. */
  only?: ReadonlySet<string>;
  /** The duties read on the unit: one that came since refuses the write (`p_seen_row_ids`, 0336). */
  seenRowIds?: readonly string[];
}

/** The bouts of the Pool a write left as they were (`crew-bouts.ts`). */
export interface PoolRoleWritten {
  /** The person fights them. */
  skippedMatchIds: string[];
  /** They have started: they keep the referee they had (ruling 1068). */
  startedMatchIds: string[];
}

/** A write another door is about to make: one Pool as a whole, or a crew per bout. */
export type RefereeWrite = { personId: string; role: string; confirm: boolean } & (
  { poolId: string } | { matchIds: readonly string[] }
);

export interface JudgedWrite {
  /** The Discouraged reasons confirmed over: what the door stores on the row. */
  stored: StoredRefereeReason[];
  /** The bouts to write. */
  matchIds: string[];
  /** The bouts of the Pool left out because the person fights them. */
  skippedMatchIds: string[];
}

/** A write judged and not yet refused: the checker's whole answer, reasons included. */
export interface JudgedVerdict {
  verdict: RefereeVerdict;
  /** The bouts to write. */
  matchIds: string[];
  /** The bouts of the Pool left out because the person fights them. */
  skippedMatchIds: string[];
  /** The bouts of the Pool left out because they have started (ruling 1068). */
  startedMatchIds: string[];
  /** A judged unit holds a team rule 8 cannot fully see: the unit's own `uncheckedFighters`. */
  uncheckedFighters: boolean;
}

interface TournamentRow {
  id: string;
  name: string;
  weapon: string | null;
}

interface PhaseRow {
  id: string;
  tournament_id: string;
  /** The pool round (0313). */
  round: number | null;
}

/** The person embed shared by the pool-member and Swiss-entrant projections. */
interface PersonEmbedRow {
  id: string;
  global_person_id: string | null;
  given_name: string | null;
  family_name: string | null;
  club_id?: string | null;
  clubs?: { name: string | null } | Array<{ name: string | null }> | null;
}

/** A `registrations` row with its person embedded — the Swiss members source. */
interface RegistrationPersonRow {
  id: string;
  person_id: string;
  persons?: PersonEmbedRow | Array<PersonEmbedRow> | null;
}

interface PoolMemberRow {
  registration_id: string | null;
  /** A team Pool's seat (0282): a team, with no Person. */
  team_id?: string | null;
  teams?: TeamEmbed | TeamEmbed[] | null;
  registrations?:
    | {
        id: string;
        person_id: string;
        persons?: {
          id: string;
          global_person_id: string | null;
          given_name: string | null;
          family_name: string | null;
          club_id?: string | null;
          clubs?: { name: string | null } | Array<{ name: string | null }> | null;
        } | null;
      }
    | Array<{
        id: string;
        person_id: string;
        persons?: {
          id: string;
          global_person_id: string | null;
          given_name: string | null;
          family_name: string | null;
          club_id?: string | null;
          clubs?: { name: string | null } | Array<{ name: string | null }> | null;
        } | null;
      }>
    | null;
}

interface MatchRow {
  id: string;
  phase_id: string;
  planned_duration_override_minutes: number | null;
  scheduled_at: string | null;
  lice_id: string | null;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  status: string;
}

interface PoolRow {
  id: string;
  phase_id: string;
  name: string;
  tier?: PoolTier | null;
  sort_order?: number;
  pool_members?: PoolMemberRow[];
  matches?: MatchRow[];
}

interface EventRefereeRow {
  person_id: string;
}

interface QualificationRow {
  person_id: string;
  role: string;
  rating: number | null;
}

interface RegistrationRow {
  id: string;
  /** Event-scoped `persons.id` — DO NOT compare against referee
   *  candidate ids without first translating to `global_person_id`. */
  person_id: string;
  tournament_id: string;
  /**
   * `persons.global_person_id` resolved via the nested join in
   * `listRegistrations`. This is the id-space the referee candidate
   * side uses (sourced from `event_referees.person_id`), so we key
   * `fighterRegistrationIdsByPerson` by it. NULL is possible for
   * unclaimed guest persons; those candidates can't be referees
   * anyway, so a NULL key just sits unused.
   */
  global_person_id: string | null;
}

interface RefereeAssignmentRow {
  id: string;
  /** Post-0063: person_id is the only identity column. */
  person_id: string;
  pool_id: string | null;
  /** R4: bracket-scoped assignments use match_id instead of pool_id. */
  match_id: string | null;
  role: string | null;
  status: string;
  auto_assigned: boolean;
  /** Raw column; read through `parseStoredReasons`. */
  conflicts_jsonb: unknown;
}

@Injectable()
export class AssignmentBoardService {
  private readonly logger = new Logger(AssignmentBoardService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly settings: SettingsService,
    private readonly staffing: StaffingService,
  ) {}

  /**
   * Persisted-only board. The auto-assign engine is NOT run here —
   * proposals only appear after the operator explicitly clicks
   * "Preview auto assign", which routes through `previewBoard()`.
   * This is the on-mount entry point for the Assignments tab.
   */
  async getBoard(eventId: string): Promise<AssignmentBoard> {
    const context = await this.loadContext(eventId);
    return this.buildBoard(context, EMPTY_PREVIEW);
  }

  /**
   * Just the referee scheduling conflicts, for the schedule board's banner.
   *
   * `getBoard` answers this already, but it answers about forty other things
   * with it — every candidate and their qualifications, one synthetic pool per
   * bracket and finals bout, capacity windows. The schedule
   * board wants one field, refreshed after every card move, over a venue's
   * wifi. Same server work, a fraction of the wire.
   *
   * `rules` is the part `getBoard` cannot give: the Discouraged rules' switches.
   * A switched-off rule leaves no amber row, and an empty list on a safety banner
   * reads as "all clear" rather than "nobody is checking"; the switches let the
   * banner tell those apart. The Impossible rules have no switch (ADR-016).
   */
  async getCrewConflicts(eventId: string): Promise<RefereeCrewConflicts> {
    const context = await this.loadContext(eventId);
    return {
      conflicts: this.judgeExisting(context),
      rules: switchesOf(context.ruleSettings),
      asOf: new Date().toISOString(),
    };
  }

  /**
   * When the Event's Workshop instructors fight or referee, for the Workshop board's red card
   * (rulings 553-555), from the same commitments the checker reads: a Pool, a Swiss phase, a
   * bracket until they are out. An Event with no unit has no fight and no duty, so nobody is
   * busy: the instructors are not read.
   */
  async getInstructorBusy(eventId: string): Promise<WorkshopInstructorBusyResult> {
    const context = await this.loadContext(eventId);
    if (context.pools.length === 0) return { busy: [] };
    const instructorIds = await loadInstructorIds(this.supabase.service, eventId);
    return { busy: instructorBusy(context.commitments, instructorIds) };
  }

  /**
   * The checker's verdicts on every existing duty of the Event, with the units they sit
   * on, for a caller that answers about part of the Event (the Pools page). One checker,
   * one answer: this is the same call the board and the banner make.
   */
  async checkEvent(
    eventId: string,
  ): Promise<{ conflicts: RefereeConflictEntry[]; units: AssignmentBoardPool[] }> {
    const context = await this.loadContext(eventId);
    return { conflicts: this.judgeExisting(context), units: context.pools };
  }

  /**
   * The first duty of `arrivals` to act on, judged on the Event as it is now, and who takes it; null
   * when none is left. `handled`: the rows of the duties already refused, or left because they have
   * started. Nothing is written here (`name-arrivals.service.ts` writes).
   */
  async nextClash(
    eventId: string,
    arrivals: readonly Arrival[],
    handled: ReadonlySet<string>,
  ): Promise<ClashPlan | null> {
    const context = await this.loadContext(eventId);
    const board = {
      units: context.pools,
      assignments: context.assignments,
      duties: this.existingDuties(context),
      candidates: engineCandidates(context.candidates),
      settings: context.ruleSettings,
      rules: {
        commitmentsByPerson: context.commitmentsByPerson,
        availabilityOf: context.availability,
        switches: switchesOf(context.ruleSettings),
      },
    };
    return firstClash(board, arrivals, handled);
  }

  /**
   * Another write door's question (W1.2): may `personId` take `role` here? Roster and
   * skill first (400), then the checker the picker and Assign use, refused as they refuse
   * (`refuseUnlessFine`). Bouts are judged one by one and merged: a crew per bout. A whole Pool is
   * judged as it is written (`judgeCrew`). A bout or a Pool the board does not hold is a plain
   * Error: an unjudged write must never pass as fine.
   */
  async judgeWrite(eventId: string, write: RefereeWrite): Promise<JudgedWrite> {
    const { verdict, matchIds, skippedMatchIds } = await this.judgeVerdict(eventId, write);
    return { stored: refuseUnlessFine(verdict, write.confirm), matchIds, skippedMatchIds };
  }

  /**
   * The same judging as `judgeWrite`, answered instead of refused: the verdict with its
   * reasons, for a door that previews (the MCP connector). Throws what `judgeWrite` throws
   * before the verdict: a roster or skill 400, a bout the board does not hold.
   */
  async judgeVerdict(eventId: string, write: RefereeWrite): Promise<JudgedVerdict> {
    const context = await this.loadContext(eventId);
    if ('poolId' in write) {
      const pool = realPool(context, write.poolId);
      if (!pool) throw new Error(`Pool ${write.poolId} is not on the referee board of ${eventId}`);
      return this.judgeUnit(context, pool, write);
    }
    const { personId } = qualifiedCandidate(context.candidates, write.personId, write.role);
    const judged = this.judgeBouts(context, write.matchIds, write.role, personId);
    return { ...judged, matchIds: [...write.matchIds], skippedMatchIds: [], startedMatchIds: [] };
  }

  /** One person on one role of a unit, as Assign would write it (`crew-bouts.ts`). */
  private judgeUnit(
    context: BoardContext,
    unit: AssignmentBoardPool,
    write: { personId: string; role: string; only?: ReadonlySet<string> | undefined },
  ): JudgedVerdict {
    const { personId } = qualifiedCandidate(context.candidates, write.personId, write.role);
    const { free, own, started } = crewBouts(unit, fightsOf(context, personId), write.only);
    return {
      verdict: this.crewVerdict(context, unit, write.role, personId, write.only),
      matchIds: free,
      skippedMatchIds: own,
      startedMatchIds: started,
      uncheckedFighters: unit.uncheckedFighters === true,
    };
  }

  /**
   * The verdict on `personId` taking `role` on a unit: the picker's, and every crew write's, so
   * they cannot disagree (ADR-016). What is judged is what is written. With no bout left out, that
   * is one duty from the unit's first bout to its last. Else, and for `only` some bouts of the unit,
   * it is the bouts left, one by one; and when only her own are left, those, which refuse (hard
   * rule 8).
   */
  private crewVerdict(
    context: BoardContext,
    unit: AssignmentBoardPool,
    role: string,
    personId: string,
    only?: ReadonlySet<string>,
  ): RefereeVerdict {
    const { free, own, started } = crewBouts(unit, fightsOf(context, personId), only);
    const asked = free.length > 0 ? free : own;
    if (asked.length === 0 || (!only && own.length + started.length === 0)) {
      return this.verdictFor(context, unitTarget(unit, role, context.clock), personId);
    }
    return this.judgeBouts(context, asked, role, personId).verdict;
  }

  /**
   * Bouts judged one by one and merged, each with the write's other bouts as duties: on the target
   * they raise nothing, and the day's bout cap counts the whole crew, not one bout (ADR-019).
   * `uncheckedFighters`: the unit of a judged bout carries the board's flag.
   */
  private judgeBouts(
    context: BoardContext,
    matchIds: readonly string[],
    role: string,
    personId: string,
  ): { verdict: RefereeVerdict; uncheckedFighters: boolean } {
    const bouts = matchIds.map((matchId) => {
      const unit = context.unitOf({ pool_id: null, match_id: matchId });
      const target = unit ? boutTarget(unit, matchId, role, context.clock) : null;
      if (!unit || !target) {
        throw new Error(`Match ${matchId} is not on the referee board of ${context.eventId}`);
      }
      return { unit, target, duty: dutyOn(target, personId, unitLabel(unit), matchId) };
    });
    const written = bouts.map((bout) => bout.duty);
    return {
      verdict: bouts.reduce(
        (merged, { target }) =>
          mergeVerdicts(merged, this.verdictFor(context, target, personId, written)),
        FINE,
      ),
      uncheckedFighters: bouts.some((bout) => bout.unit.uncheckedFighters === true),
    };
  }

  /**
   * Same shape as `getBoard()` but with the auto-assign engine
   * proposals overlaid. Slots that get a chip from the engine (with
   * no matching persisted row) carry `assignment.isProposal: true`
   * so the UI can render them distinctly.
   */
  async previewBoard(eventId: string): Promise<AssignmentBoard> {
    const context = await this.loadContext(eventId);
    const preview = await this.previewFromContext(context);
    return this.buildBoard(context, preview);
  }

  async preview(eventId: string): Promise<AssignmentResult> {
    const context = await this.loadContext(eventId);
    return this.previewFromContext(context);
  }

  /**
   * Distinct referee roles a per-match referee column should render
   * for this tournament. Source of truth is the resolved staffing
   * config — `pool[].allowedSkillIds` covers both system skills
   * (arbitre_declarant / assesseur / table) and any custom skills
   * the event configured. We dedupe across slots, then look up
   * `referee_skills.name` for the human-readable column header.
   * Roles preserve the slot order they appeared in.
   */
  async getPoolMatchRoleConfig(
    tournamentId: string,
  ): Promise<{ roles: Array<{ id: string; displayName: string }> }> {
    const config = await this.staffing.getResolvedConfigForAssignmentBoard(tournamentId);

    const orderedDistinct: string[] = [];
    const seen = new Set<string>();
    for (const slot of config.pool) {
      for (const skillId of slot.allowedSkillIds) {
        if (seen.has(skillId)) continue;
        seen.add(skillId);
        orderedDistinct.push(skillId);
      }
    }

    if (orderedDistinct.length === 0) return { roles: [] };

    const { data: skills, error } = await this.supabase.service
      .from('referee_skills')
      .select('id, name')
      .in('id', orderedDistinct);
    if (error) throw databaseFailed('the read of referee_skills', error);

    const nameById = new Map<string, string>(
      ((skills ?? []) as Array<{ id: string; name: string }>).map((s) => [s.id, s.name]),
    );

    // A skill deleted since has no name: the page words it ("Role removed"), never the id.
    return {
      roles: orderedDistinct.map((id) => ({ id, displayName: nameById.get(id) ?? '' })),
    };
  }

  /**
   * The take-off doors: "Clear all", "Clear this Pool", "Clear this round" and "Unassign". Each reads
   * which duties it is about and hands them to one owner (`take_off_referees`, 0336), which refuses a
   * locked board. A bout that has started keeps its referee (ruling 1068): `stayed` says how many
   * rows are left on one, and when that is all there was, 409 `referee_duty_started`.
   */
  private async takeOff(eventId: string, rowIds: readonly string[]): Promise<TakenOff> {
    const taken = await takeOffReferees(this.supabase.service, eventId, rowIds);
    if (taken.deleted === 0 && taken.stayed > 0) throw refereeDutyStarted();
    return taken;
  }

  /** "Clear all" on the Assignments tab: every duty of the Event, a Lice's too. */
  async clearEventAssignments(eventId: string): Promise<TakenOff> {
    const rows = await this.dutyIds('event_id', [eventId]);
    return this.takeOff(
      eventId,
      rows.map((row) => row.id),
    );
  }

  /** "Clear this Pool": the duties on the whole Pool and on each of its bouts. */
  async clearPoolAssignments(poolId: string): Promise<TakenOff> {
    const matchIds = await this.boutIds('pool_id', poolId);
    return this.takeOffAll([
      ...(await this.dutyIds('pool_id', [poolId])),
      ...(await this.dutyIds('match_id', matchIds)),
    ]);
  }

  /**
   * "Clear this round": every duty of one Swiss round, across all its pistes. The Pool's own read
   * cannot serve this: it keys on `pool_id`, and a Swiss phase creates no `pools` rows at all.
   */
  async clearSwissRoundAssignments(roundId: string): Promise<TakenOff> {
    const matchIds = await this.boutIds('swiss_round_id', roundId);
    return this.takeOffAll(await this.dutyIds('match_id', matchIds));
  }

  /** Duties of one Pool or round, so of one Event; none is nothing to do. */
  private async takeOffAll(rows: readonly { id: string; event_id: string }[]): Promise<TakenOff> {
    const eventId = rows[0]?.event_id;
    if (!eventId) return { deleted: 0, stayed: 0 };
    return this.takeOff(
      eventId,
      rows.map((row) => row.id),
    );
  }

  /** Every duty row whose `column` is one of `ids`, every page. */
  private dutyIds(
    column: 'event_id' | 'pool_id' | 'match_id',
    ids: readonly string[],
  ): Promise<Array<{ id: string; event_id: string }>> {
    return readEveryRowOfListOrFault<{ id: string; event_id: string }>(
      'the read of referee_assignments',
      ids,
      (piece) =>
        this.supabase.service.from('referee_assignments').select('id, event_id').in(column, piece),
    );
  }

  /** The bouts of a Pool or of a Swiss round, every page. */
  private async boutIds(column: 'pool_id' | 'swiss_round_id', id: string): Promise<string[]> {
    const rows = await readEveryRowOfListOrFault<{ id: string }>(
      'the read of matches',
      [id],
      (piece) => this.supabase.service.from('matches').select('id').in(column, piece),
    );
    return rows.map((row) => row.id);
  }

  /**
   * "Unassign" on a place of the board: the whole place that shows this duty goes (`rowsOfPlace`),
   * so a Swiss crew goes from every bout of its round and piste, and a Pool's place from every bout,
   * whoever shares it. Taking off the one row the page held would leave the referee booked on, and
   * paid for, the rest.
   */
  async deleteAssignment(assignmentId: string): Promise<TakenOff> {
    const { data, error } = await this.supabase.service
      .from('referee_assignments')
      .select('id, event_id')
      .eq('id', assignmentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of referee_assignments', error);
    if (!data) throw new NotFoundException(`Assignment ${assignmentId} not found`);
    const { event_id: eventId } = data as { id: string; event_id: string };
    const context = await this.loadContext(eventId);
    const held = context.assignments.find((row) => row.id === assignmentId);
    const unit = held ? context.unitOf(held) : null;
    return this.takeOff(
      eventId,
      unit
        ? rowsOfPlace(unit, slotsOf(context, unit), dutiesOn(context, unit), assignmentId)
        : [assignmentId],
    );
  }

  /**
   * Run the engine and persist its whole answer, replacing the auto-assigned
   * rows it owns.
   *
   * Refuses on a locked board, like every other bulk path here
   * (`clearEventAssignments`, `clearPoolAssignments`, `clearSwissRoundAssignments`,
   * `removeAssignment`). This one was the exception, and it is the most
   * destructive of the five: `persistAssignments(replaceAutoAssigned=true)`
   * deletes before it inserts, so a re-run silently threw away assignments an
   * operator had confirmed. The UI already greys the Apply button on a locked
   * board and puts Unlock beside it — this closes the ways round the screen: a
   * direct API call, a board fetched before someone else locked it, a second tab.
   */
  async applyPreview(eventId: string): Promise<AssignmentResult & { persisted: number }> {
    const context = await this.loadContext(eventId);
    if (context.locked) {
      throw new ConflictException(
        'Assignments are locked. Unlock the board before re-running auto-assign.',
      );
    }
    const result = await this.previewFromContext(context);
    // Before anything is deleted: the engine asked the checker, so a refused row is a bug.
    this.assertEngineRowsFine(context, result.assignments);
    await this.persistAssignments(eventId, context, result.assignments);
    return { ...result, persisted: result.assignments.length };
  }

  /**
   * One person takes one role on a whole Pool, or the role is cleared there: the one owner of the
   * three Pool-wide doors (ruling 1064), the Pools page's Pool strip, Assign and the assistant.
   * 409 while the board is locked, and what the checker refuses; the write itself is one
   * transaction (`write_referee_role`, 0336).
   */
  async setPoolRole(eventId: string, write: PoolRoleWrite): Promise<PoolRoleWritten> {
    const context = await this.loadContext(eventId);
    if (context.locked) throw refereeBoardLocked();
    const pool = realPool(context, write.poolId);
    if (!pool) throw new NotFoundException(`Pool ${write.poolId} not found for event ${eventId}`);
    return this.writeCrew(context, pool, write);
  }

  /**
   * One person takes one role on one bout, or the role is cleared there: the one owner of the bout
   * doors, the Pools page's per-bout crew, the bracket override, the assistant and Claude's swap. The
   * Pool's other bouts keep who holds the role on them (`write_referee_role`). A bout that has
   * started may be corrected.
   */
  async setBoutRole(
    eventId: string,
    write: { matchId: string; role: string; personId: string | null; confirm: boolean },
  ): Promise<void> {
    const { matchId, role, personId, confirm } = write;
    await assertRefereeBoardUnlocked(this.supabase.service, eventId);
    const matchIds = [matchId];
    const stored =
      personId === null
        ? []
        : (await this.judgeWrite(eventId, { matchIds, role, personId, confirm })).stored;
    await writeRefereeRole(this.supabase.service, {
      eventId,
      role,
      poolId: null,
      matchIds,
      waitingOnly: false,
      personId,
      replaces: null,
      stored,
    });
  }

  /** Judges one person on one role of a unit, then writes the bouts the write covers. */
  private async writeCrew(
    context: BoardContext,
    unit: AssignmentBoardPool,
    write: Omit<PoolRoleWrite, 'poolId'>,
  ): Promise<PoolRoleWritten> {
    const { personId, role, only } = write;
    const bouts = crewBouts(
      unit,
      personId === null ? new Set() : fightsOf(context, personId),
      only,
    );
    if (personId !== null && write.others && heldElsewhere(write.others, personId, role, bouts)) {
      throw refereeInOtherPlace();
    }
    const stored =
      personId === null
        ? []
        : refuseUnlessFine(
            this.judgeUnit(context, unit, { personId, role, only }).verdict,
            write.confirm,
          );
    if (bouts.free.length === 0 && bouts.started.length > 0) throw refereeDutyStarted();
    const kind = unit.kind ?? 'pool';
    // A Pool with no bout yet takes its crew whole; a round is its bouts.
    if (bouts.free.length === 0 && kind !== 'pool') throw refereeNoBout();
    await writeRefereeRole(this.supabase.service, {
      eventId: context.eventId,
      role,
      // A Pool row is a real Pool's: every other unit is written bout by bout.
      poolId: isMatchScopedKind(kind) ? null : unit.id,
      matchIds: bouts.free,
      // A bracket bout is a correction, fought or not (`crewBouts`).
      waitingOnly: kind === 'pool' || kind === 'swiss',
      personId,
      replaces: write.replaces ?? null,
      otherRoles: write.otherRoles ?? [],
      seenRowIds: write.seenRowIds ?? null,
      stored,
    });
    return { skippedMatchIds: bouts.own, startedMatchIds: bouts.started };
  }

  async applyManual(eventId: string, dto: ManualAssignmentDto) {
    const context = await this.loadContext(eventId);
    // `locked` is `referee-lock.ts`'s rule over the rows the board already read.
    if (context.locked) throw refereeBoardLocked();
    const pool = context.pools.find((p) => p.id === dto.poolId);
    if (!pool) throw new NotFoundException(`Pool ${dto.poolId} not found for event ${eventId}`);

    // R2 + R4: the role must be in the resolved slot config's allowed
    // skills for this pool's tournament, picking the right slice
    // (pool / bracket / finals) based on the pool's R4 `kind`. The
    // hard-coded floor (Décl / Asses / Table) still passes when no
    // Staffing rows exist, so legacy requests keep working unchanged.
    const { role, slotIndex } = dto;
    if (
      !slotsOf(context, pool).some(
        (slot) =>
          slot.allowedSkillIds.includes(role) &&
          (slotIndex === undefined || slot.index === slotIndex),
      )
    ) {
      throw new BadRequestException(
        `Role ${role} is not allowed for this ${pool.kind ?? 'pool'} under the current Staffing config`,
      );
    }

    if (!dto.personId) {
      throw new BadRequestException('personId is required');
    }
    await this.writeCrew(context, pool, {
      role,
      personId: dto.personId,
      confirm: dto.confirm === true,
      ...(dto.onlyEmptyBouts
        ? emptyBoutsAsked(context, pool, dto)
        : placeAsked(context, pool, dto)),
    });

    return this.getBoard(eventId);
  }

  /** The verdict on `personId` taking `target`, over the whole Event (ADR-016). */
  private verdictFor(
    context: BoardContext,
    target: RefereeTarget,
    personId: string,
    unwritten: readonly RefereeCommitment[] = [],
  ): RefereeVerdict {
    return checkReferee({
      personId,
      target,
      commitments: [...(context.commitmentsByPerson.get(personId) ?? []), ...unwritten],
      availability: context.availability(personId),
      switches: switchesOf(context.ruleSettings),
    });
  }

  /**
   * Every existing duty re-judged without itself (ADR-016 "later changes"), each reason
   * already confirmed over marked (ruling 135), one entry per person, unit and role.
   * Duties the checker has nothing to say about are left out.
   */
  private judgeExisting(context: BoardContext): RefereeConflictEntry[] {
    const duties = this.existingDuties(context);
    const verdicts = checkAssignments(
      duties,
      context.commitments,
      context.availability,
      switchesOf(context.ruleSettings),
    );
    const nameOf = new Map(context.candidates.map((c) => [c.personId, c.displayName]));
    const entries = new Map<string, RefereeConflictEntry>();
    for (const duty of duties) {
      const verdict = markConfirmed(verdicts.get(duty.id)!, duty.stored);
      if (verdict.reasons.length === 0) continue;
      const key = `${duty.unit.id}:${duty.personId}:${duty.target.role}`;
      const seen = entries.get(key);
      const startMs = Math.min(
        duty.target.window?.startMs ?? Infinity,
        seen?.start ? Date.parse(seen.start) : Infinity,
      );
      entries.set(key, {
        assignmentId: seen?.assignmentId ?? duty.rowIds[0]!,
        personId: duty.personId,
        personName: nameOf.get(duty.personId) ?? '',
        unitId: duty.unit.id,
        unitName: unitLabel(duty.unit),
        tournamentId: duty.unit.tournamentId,
        role: duty.target.role,
        start: Number.isFinite(startMs) ? new Date(startMs).toISOString() : null,
        ...mergeVerdicts(seen ?? FINE, verdict),
      });
    }
    return [...entries.values()];
  }

  /**
   * One duty per thing a crew stands on, as it was judged when it was written (`crewVerdict`): a
   * Pool-scoped row over its Pool, and a Match-scoped row over its bout. A Swiss or bracket crew is
   * written one row per bout: the rows of somebody on every live bout of the unit are one duty over
   * the whole unit, the picker's target. Somebody on some of them (who came in after the first bout,
   * or left then) is judged on those alone: the others are not hers.
   */
  private existingDuties(context: BoardContext): BoardDuty[] {
    const crewRows = this.crewRows(context);
    const heldByCrew = new Map<string, Set<string>>();
    for (const { row, crew } of crewRows) {
      if (row.match_id === null) continue;
      heldByCrew.set(crew, (heldByCrew.get(crew) ?? new Set<string>()).add(row.match_id));
    }
    const duties = new Map<string, BoardDuty>();
    for (const { row, role, unit, crew } of crewRows) {
      const wholeUnit =
        row.match_id === null ||
        (isMatchScopedKind(unit.kind ?? 'pool') && holdsWholeUnit(unit, heldByCrew.get(crew)!));
      const id = `${crew}:${wholeUnit ? '' : row.match_id}`;
      const stored = parseStoredReasons(row.conflicts_jsonb);
      const seen = duties.get(id);
      if (seen) {
        seen.rowIds.push(row.id);
        // Written in two times, each with what was confirmed then: confirmed when either row says so.
        seen.stored = [...seen.stored, ...stored];
        continue;
      }
      duties.set(id, {
        id,
        rowIds: [row.id],
        personId: row.person_id,
        label: unitLabel(unit),
        unit,
        target: wholeUnit
          ? unitTarget(unit, role, context.clock)
          : assignmentTarget({ ...row, role }, unit, context.clock),
        stored,
      });
    }
    return [...duties.values()];
  }

  /**
   * The duty rows that sit on a unit of the board, on a bout that is not voided; `crew`: one person
   * in one role of one unit.
   */
  private crewRows(context: BoardContext) {
    return context.assignments.flatMap((row) => {
      const unit = context.unitOf(row);
      if (!unit || !row.role || !row.person_id || isOnVoidedBout(unit, row)) return [];
      return [{ row, role: row.role, unit, crew: `${unit.id}:${row.person_id}:${row.role}` }];
    });
  }

  /** The board's rows: units, candidates, assignments, settings (`loadContext` adds the rest). */
  private async loadBoardRows(eventId: string) {
    // The Event's clock: a unit's date, the date of an availability row and the minutes of its
    // window are all read on it, the one the organiser and the schedule board already use. Read
    // from the row rather than defaulted here, so an Event on another continent buckets its
    // own days.
    const { data: eventRow, error: eventError } = await this.supabase.service
      .from('events')
      .select('timezone')
      .eq('id', eventId)
      .maybeSingle();
    // A 5xx, never "no clock": that would misplace every referee's day check (ADR-016).
    if (eventError) throw new Error(`Could not read the Event: ${eventError.message}`);
    const eventRowTyped = eventRow as { timezone: string | null } | null;
    // `events.timezone` is NOT NULL DEFAULT 'Europe/Paris' (migration 0102), so
    // a null here means the row was missing, not that the column was empty.
    // Measuring the day the way the platform does beats refusing to load a board.
    const eventTimezone = eventRowTyped?.timezone ?? DEFAULT_EVENT_TIMEZONE;

    // The Discouraged rules' switches (own Pool, Pool running, two roles, attending, rest, the
    // cap) and the capacity warning's: read by the checker at every door. The Impossible rules
    // have none (ADR-016).
    const ruleSettings = await this.settings.getSettings(eventId);

    const tournaments = await this.listTournaments(eventId);
    if (tournaments.length === 0) {
      return {
        eventId,
        eventTimezone,
        ruleSettings,
        tournaments,
        phases: [] as PhaseRow[],
        pools: [] as AssignmentBoardPool[],
        candidates: [] as AssignmentBoardCandidate[],
        declaredAvailability: new Map<string, DeclaredAvailability>(),
        assignments: [] as RefereeAssignmentRow[],
        fighterRegistrationIdsByPerson: new Map<string, string[]>(),
        personIdsByTeam: new Map<string, string[]>(),
        slotConfigByTournament: new Map<string, ResolvedConfig>(),
        locked: false,
      };
    }

    const tournamentIds = tournaments.map((t) => t.id);
    const phases = await this.listPhases(tournamentIds);
    const phaseById = new Map(phases.map((p) => [p.id, p]));
    const tournamentById = new Map(tournaments.map((t) => [t.id, t]));
    const pools = await this.listPools(
      phases.map((p) => p.id),
      phaseById,
      tournamentById,
    );
    const candidates = await this.listCandidates(eventId);
    const declaredAvailability = await loadDeclaredAvailability(this.supabase.service, eventId);
    const registrations = await this.listRegistrations(tournamentIds);
    // Key by `global_person_id` so the map's keys live in the same
    // id-space as the referee candidate (`event_referees.person_id`).
    // A NULL global id (unclaimed guest persons) means the candidate
    // can't be a referee anyway — skip them; no candidate would look
    // up a NULL key.
    const fighterRegistrationIdsByPerson = new Map<string, string[]>();
    for (const registration of registrations) {
      if (!registration.global_person_id) continue;
      const existing = fighterRegistrationIdsByPerson.get(registration.global_person_id) ?? [];
      existing.push(registration.id);
      fighterRegistrationIdsByPerson.set(registration.global_person_id, existing);
    }
    const assignments = await this.listAssignments(eventId);

    // R2: resolve the slot config once per tournament. We bypass the
    // staffing service's auth gate here — this code path is already
    // gated by the assignment-board controller's scorekeeper check, and
    // we don't have a user id at this depth without threading one in.
    // Reads only — no writes — and only against the tournament's own
    // event, so the bypass is bounded.
    const slotConfigByTournament = new Map<string, ResolvedConfig>();
    for (const tournament of tournaments) {
      const config = await this.staffing.getResolvedConfigForAssignmentBoard(tournament.id);
      slotConfigByTournament.set(tournament.id, config);
    }

    // R4: bracket matches (single_elim / double_elim phases). Each
    // bracket match becomes a synthetic single-match "pool" in the
    // engine pipeline so it gets the same slot-config + conflict
    // detection as real pools.
    const bracketPools = await this.loadBracketAsPools(tournamentIds, tournamentById);
    // Swiss phases contribute one unit per (round × piste) — several bouts per
    // unit, unlike bracket's one.
    const swissPools = await this.loadSwissRoundsAsPools(tournamentIds, tournamentById);
    // Every bout's planned length in ONE resolution for the whole board
    // (ADR-018), then each unit's end from its bouts (`board-unit-ends.ts`).
    const drafts = [...pools, ...swissPools, ...bracketPools];
    // The members of every team on the board, read once (call 10): each named member fights the
    // whole team Match; a unit holding a team rule 8 cannot fully see is marked (call 9).
    const teamIds = [...new Set(drafts.flatMap(teamIdsOf))];
    const { personIdsByTeam, uncheckedTeamIds } = teamFightersOf(
      teamIds,
      teamIds.length === 0 ? [] : await teamRostersOf(this.supabase.service, { teamIds }),
    );
    const allPools = flagUncheckedUnits(
      finishBoardUnits(
        drafts,
        await resolveMatchLengths(this.supabase.service, eventId, lengthInputsOf(drafts)),
      ),
      uncheckedTeamIds,
    );

    // Fighter source-of-truth: pool_members. listRegistrations above is
    // status-filtered ('registered'|'checked_in'), which silently drops
    // anyone whose registration row drifts to another state — leaving
    // the engine's hard fighter-conflict filter unable to see them and
    // letting them be auto-assigned as a referee on their own pool.
    // Merge every (personId, registrationId) pair from pool.members so
    // pool membership wins regardless of registration status.
    for (const pool of allPools) {
      for (const member of pool.members) {
        // A team's seat is not a person (its members are in `personIdsByTeam`), and rule 8 cannot
        // see a Fighter with no Global Person: neither is keyed here.
        if (member.registrationId === null || member.personId === null) continue;
        const existing = fighterRegistrationIdsByPerson.get(member.personId) ?? [];
        if (!existing.includes(member.registrationId)) {
          existing.push(member.registrationId);
          fighterRegistrationIdsByPerson.set(member.personId, existing);
        }
      }
    }

    return {
      eventId,
      eventTimezone,
      ruleSettings,
      tournaments,
      phases,
      pools: allPools,
      candidates,
      declaredAvailability,
      assignments,
      fighterRegistrationIdsByPerson,
      personIdsByTeam,
      slotConfigByTournament,
      locked: assignments.some((a) => a.status === 'confirmed'),
    };
  }

  /**
   * Everything a board read needs: the rows (`loadBoardRows`), and on top of them every
   * commitment in the Event as the one checker reads them (`event-commitments.ts`, ADR-016)
   * with each referee's declared availability, and the Pool-phase programme bars a Pool's
   * span ends with (`resolvePoolBlocks`, call 19; a failed read is a 400).
   */
  private async loadContext(eventId: string) {
    const rows = await this.loadBoardRows(eventId);
    const personIdByRegistration = new Map<string, string>();
    for (const [personId, registrationIds] of rows.fighterRegistrationIdsByPerson) {
      for (const registrationId of registrationIds) {
        personIdByRegistration.set(registrationId, personId);
      }
    }
    // No unit, nothing to judge: the Workshop read is skipped.
    const sessions =
      rows.pools.length === 0 ? [] : await loadWorkshopSessions(this.supabase.service, eventId);
    const poolTournamentIds = rows.pools.flatMap((unit) =>
      (unit.kind ?? 'pool') === 'pool' && unit.tournamentId ? [unit.tournamentId] : [],
    );
    const poolBars = await resolvePoolBlocks(this.supabase.service, this.logger, eventId, [
      ...new Set(poolTournamentIds),
    ]);
    const clock = boardClock(rows.pools, (iso) => zonedDay(iso, rows.eventTimezone));
    const commitments = buildCommitments({
      units: rows.pools,
      clock,
      personIdByRegistration,
      personIdsByTeam: rows.personIdsByTeam,
      assignments: rows.assignments,
      sessions,
      poolBars,
    });
    // The picker asks about every candidate for every slot: hand it one person's list.
    const commitmentsByPerson = byPerson(commitments);
    const fightsByPerson = new Map<string, Set<string>>();
    for (const fight of commitments) {
      if (fight.kind !== 'fight') continue;
      const own = fightsByPerson.get(fight.personId) ?? new Set<string>();
      fightsByPerson.set(fight.personId, own.add(fight.matchId));
    }
    const availability = availabilityOf(rows.declaredAvailability, rows.eventTimezone);
    return {
      ...rows,
      personIdByRegistration,
      sessions,
      poolBars,
      clock,
      commitments,
      commitmentsByPerson,
      fightsByPerson,
      unitOf: unitIndex(rows.pools),
      availability,
    };
  }

  /**
   * R4: load bracket matches as synthetic "pool of one match" entries.
   * `kind` and `matchIds` on each entry let the rest of the pipeline
   * (engine slot config, board grouping, persistence) treat them
   * correctly without scattering bracket-specific code paths.
   *
   * `classifyBracketMatch` decides between 'bracket' and 'finals' based
   * on the match's round vs. the phase's max round (last round = final
   * + 3rd-place; round-before-last = semis). All three slot configs
   * (pool/bracket/finals) are resolved per tournament, so the synthetic
   * pool's downstream slot lookup falls through cleanly.
   */
  private async loadBracketAsPools(
    tournamentIds: string[],
    tournamentById: Map<string, TournamentRow>,
  ): Promise<DraftBoardUnit[]> {
    if (tournamentIds.length === 0) return [];
    const { data: bracketPhases, error: phErr } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id, type')
      .in('tournament_id', tournamentIds)
      .in('type', ['single_elim', 'double_elim']);
    if (phErr) throw databaseFailed('the read of phases', phErr);
    const phases = (bracketPhases ?? []) as Array<{
      id: string;
      tournament_id: string;
      type: string;
    }>;
    if (phases.length === 0) return [];
    const phaseById = new Map(phases.map((p) => [p.id, p]));

    const matchRows = (await this.readMatchesPaged(
      'phase_id',
      phases.map((p) => p.id),
      'id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, bracket_slot_id, match_number_label, status, winner_registration_id, red_team_id, blue_team_id, winner_team_id, end_reason',
    )) as Array<{
      id: string;
      phase_id: string;
      planned_duration_override_minutes: number | null;
      scheduled_at: string | null;
      lice_id: string | null;
      red_registration_id: string | null;
      blue_registration_id: string | null;
      bracket_slot_id: string | null;
      match_number_label: string | null;
      status: string;
      winner_registration_id: string | null;
      red_team_id: string | null;
      blue_team_id: string | null;
      winner_team_id: string | null;
      end_reason: string | null;
    }>;
    if (matchRows.length === 0) return [];

    // Pull bracket_slots so we know each match's round/position. Match
    // round is what drives finals classification.
    const slotIds = Array.from(
      new Set(matchRows.map((m) => m.bracket_slot_id).filter((id): id is string => !!id)),
    );
    const slotInfo = new Map<string, { round: number; position: number; phaseId: string }>();
    // In pieces of 200 ids: a bracket of more bouts outgrows one request line. A piece of 200
    // ids holds at most 200 rows, so it is not paged.
    for (const piece of inListChunks(slotIds)) {
      const { data: slots, error: slErr } = await this.supabase.service
        .from('bracket_slots')
        .select('id, phase_id, round, position')
        .in('id', piece);
      if (slErr) throw databaseFailed('the read of bracket_slots', slErr);
      for (const r of (slots ?? []) as Array<{
        id: string;
        phase_id: string;
        round: number;
        position: number;
      }>) {
        slotInfo.set(r.id, { round: r.round, position: r.position, phaseId: r.phase_id });
      }
    }

    // Per-phase max round (needed to identify finals/semis).
    const maxRoundByPhase = new Map<string, number>();
    for (const m of matchRows) {
      const info = m.bracket_slot_id ? slotInfo.get(m.bracket_slot_id) : null;
      if (!info) continue;
      const current = maxRoundByPhase.get(info.phaseId) ?? 0;
      if (info.round > current) maxRoundByPhase.set(info.phaseId, info.round);
    }

    // Put back in the order the bracket runs: the rows came in id order (`inBracketOrder`).
    const units = matchRows.map((m) => {
      const phase = phaseById.get(m.phase_id);
      const tournament = phase ? tournamentById.get(phase.tournament_id) : undefined;
      const info = m.bracket_slot_id ? (slotInfo.get(m.bracket_slot_id) ?? null) : null;
      const maxRound = maxRoundByPhase.get(m.phase_id) ?? 0;
      const kind = AssignmentBoardService.classifyBracketMatchKind(info, maxRound);

      return {
        id: `match-${m.id}`,
        // Unified code via the shared formatRoundCode helper so the
        // bracket page, scoring app, scoreboard, and this referee
        // board all agree. Bracket rounds get the LSW-B-QF-M1 shape;
        // play-ins (round 0) get LSW-B-PI-M5. 2^maxRound derives a
        // bracketSize the helper uses for QF/SF/F/Rn naming. A bout made by
        // hand holds no bracket place: `LSW-B-M7`, never its id (ruled 2026-10-15).
        name: formatRoundCode({
          weapon: tournament?.weapon ?? null,
          poolNumber: null,
          bracketRound: info?.round ?? null,
          bracketSize: info && maxRound > 0 ? 2 ** maxRound : null,
          inBracket: true,
          matchNumber: info ? info.position : m.match_number_label,
        }),
        tournamentId: tournament?.id ?? '',
        tournamentName: tournament?.name ?? '',
        liceId: m.lice_id,
        kind,
        matchIds: [m.id],
        ...(info
          ? {
              bracketRound: info.round,
              bracketPosition: info.position,
              bracketMaxRound: maxRound,
            }
          : {}),
        members: [],
        matches: [
          {
            id: m.id,
            scheduledAt: m.scheduled_at,
            phaseId: m.phase_id,
            plannedDurationOverrideMinutes: m.planned_duration_override_minutes,
            liceId: m.lice_id,
            redRegistrationId: m.red_registration_id,
            blueRegistrationId: m.blue_registration_id,
            status: m.status,
            winnerRegistrationId: m.winner_registration_id,
            redTeamId: m.red_team_id,
            blueTeamId: m.blue_team_id,
            winnerTeamId: m.winner_team_id,
            endReason: m.end_reason,
          },
        ],
        roleSlots: [],
      };
    });
    return inBracketOrder(units);
  }

  /**
   * Load a Swiss phase as synthetic units, one per **(round × piste)**.
   *
   * Unlike a bracket match, a Swiss unit wraps several bouts: the consecutive
   * matches of round N that run on lice L. That is genuinely pool-shaped —
   * one crew, one piste, back-to-back bouts — so the rest and
   * no-back-to-back constraints downstream stay meaningful.
   *
   * `members` is the FULL round's competitors, across every piste, not just
   * this unit's. A fighter competing in round N must not referee round N
   * whichever piste either of them is on, because both run at the same time.
   */
  private async loadSwissRoundsAsPools(
    tournamentIds: string[],
    tournamentById: Map<string, TournamentRow>,
  ): Promise<DraftBoardUnit[]> {
    const loaded = await this.loadSwissPhaseData(tournamentIds);
    if (!loaded) return [];
    const { tournamentIdByPhase, rounds, matches } = loaded;

    const regIdsByRound = registrationIdsByRound(matches);
    const memberByRegId = await this.loadSwissMembers(
      [...new Set(matches.flatMap((m) => [m.redRegistrationId, m.blueRegistrationId]))].filter(
        (id): id is string => id !== null,
      ),
    );

    return groupSwissMatchesIntoUnits(rounds, matches).map((unit) => {
      const tournamentId = tournamentIdByPhase.get(unit.phaseId);
      return toSwissBoardPool(
        unit,
        tournamentId ? tournamentById.get(tournamentId) : undefined,
        [...(regIdsByRound.get(unit.roundId) ?? [])]
          .map((regId) => memberByRegId.get(regId))
          .filter((m): m is AssignmentBoardPool['members'][number] => m !== undefined),
      );
    });
  }

  /**
   * The three reads behind {@link loadSwissRoundsAsPools}: swiss phases →
   * their rounds → those rounds' matches. Returns null as soon as a level is
   * empty, so the caller does no work and the query chain short-circuits.
   */
  private async loadSwissPhaseData(tournamentIds: string[]): Promise<{
    tournamentIdByPhase: Map<string, string>;
    rounds: SwissUnitRound[];
    matches: SwissUnitMatch[];
  } | null> {
    if (tournamentIds.length === 0) return null;
    const { data: swissPhases, error: phErr } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id')
      .in('tournament_id', tournamentIds)
      .eq('type', 'swiss');
    if (phErr) throw databaseFailed('the read of phases', phErr);
    const phases = (swissPhases ?? []) as Array<{ id: string; tournament_id: string }>;
    if (phases.length === 0) return null;

    const { data: roundRows, error: rErr } = await this.supabase.service
      .from('swiss_rounds')
      .select('id, phase_id, round_number')
      .in(
        'phase_id',
        phases.map((p) => p.id),
      );
    if (rErr) throw databaseFailed('the read of swiss_rounds', rErr);
    const rounds = (
      (roundRows ?? []) as Array<{ id: string; phase_id: string; round_number: number }>
    ).map<SwissUnitRound>((r) => ({
      id: r.id,
      phaseId: r.phase_id,
      roundNumber: r.round_number,
    }));
    if (rounds.length === 0) return null;

    const matches = await this.loadSwissMatchRows(rounds.map((r) => r.id));
    if (matches.length === 0) return null;

    return {
      tournamentIdByPhase: new Map(phases.map((p) => [p.id, p.tournament_id])),
      rounds,
      matches,
    };
  }

  /** Every match of the given Swiss rounds, in the units grouper's shape. */
  private async loadSwissMatchRows(roundIds: string[]): Promise<SwissUnitMatch[]> {
    const data = await this.readMatchesPaged(
      'swiss_round_id',
      roundIds,
      'id, phase_id, planned_duration_override_minutes, swiss_round_id, scheduled_at, lice_id, red_registration_id, blue_registration_id, status',
    );
    return (
      data as Array<{
        id: string;
        phase_id: string;
        planned_duration_override_minutes: number | null;
        swiss_round_id: string | null;
        scheduled_at: string | null;
        lice_id: string | null;
        red_registration_id: string | null;
        blue_registration_id: string | null;
        status: string;
      }>
    )
      .filter((m): m is typeof m & { swiss_round_id: string } => m.swiss_round_id !== null)
      .map((m) => ({
        id: m.id,
        phaseId: m.phase_id,
        plannedDurationOverrideMinutes: m.planned_duration_override_minutes,
        swissRoundId: m.swiss_round_id,
        liceId: m.lice_id,
        scheduledAt: m.scheduled_at,
        redRegistrationId: m.red_registration_id,
        blueRegistrationId: m.blue_registration_id,
        status: m.status,
      }));
  }

  /**
   * Every bout of these phases or Swiss rounds, page after page by id (ruling 1138: PostgREST
   * cuts a read at 1,000 rows and says nothing, and a cut bracket would look free). A refused
   * page answers through `databaseFailed`, like the board's other failed reads.
   */
  private async readMatchesPaged(
    column: 'phase_id' | 'swiss_round_id',
    ids: readonly string[],
    columns: string,
  ): Promise<Array<Record<string, unknown>>> {
    try {
      return await readEveryRowInChunks<string, Record<string, unknown>>(ids, (piece, after) => {
        const query = this.supabase.service
          .from('matches')
          .select(columns)
          .in(column, piece)
          .order('id', { ascending: true });
        const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
        // `columns` is no literal, so the client cannot type the rows: each caller names them.
        return page as unknown as PromiseLike<PageAnswer<Record<string, unknown>>>;
      });
    } catch (err) {
      if (err instanceof PageReadFailed) throw databaseFailed('a paged read of matches', err);
      throw err;
    }
  }

  /**
   * Registration → board member, for the Swiss overlap guard.
   *
   * `personId` resolves to `persons.global_person_id`, the id-space the
   * referee candidates come from (`event_referees.person_id`). Projecting the
   * event-scoped `persons.id` would compare two unrelated UUID spaces and
   * silently never match — the Denis-Allaume bug.
   */
  private async loadSwissMembers(
    registrationIds: string[],
  ): Promise<Map<string, AssignmentBoardPool['members'][number]>> {
    const out = new Map<string, AssignmentBoardPool['members'][number]>();
    if (registrationIds.length === 0) return out;
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select(
        'id, person_id, persons(id, global_person_id, given_name, family_name, club_id, clubs(name))',
      )
      .in('id', registrationIds);
    if (error) throw databaseFailed('the read of registrations', error);
    for (const row of (data ?? []) as unknown as RegistrationPersonRow[]) {
      const person = this.firstRelation(row.persons);
      const club = this.firstRelation(person?.clubs);
      // Swiss has no team path: a Swiss member is a Fighter.
      out.set(row.id, {
        sideId: row.id,
        kind: 'individual',
        registrationId: row.id,
        personId: person?.global_person_id ?? null,
        personName: this.formatName(person),
        clubLabel: club?.name ?? null,
        colour: null,
        logoUrl: null,
      });
    }
    return out;
  }

  /**
   * R4: medal-set detection.
   *   - Final match: round = maxRound, position = 1
   *   - 3rd-place (bronze) match: round = maxRound, position = 2 (if bronze is on)
   *   - Semifinals: round = maxRound - 1
   * Everything else in the bracket is 'bracket'. When we can't read the
   * slot info, default to 'bracket' so unknowns don't silently get the
   * heavier finals config.
   */
  static classifyBracketMatchKind(
    info: { round: number; position: number; phaseId: string } | null,
    maxRound: number,
  ): 'bracket' | 'finals' {
    if (!info || maxRound === 0) return 'bracket';
    if (info.round === maxRound) return 'finals'; // final + bronze share this round
    if (info.round === maxRound - 1) return 'finals'; // semis
    return 'bracket';
  }

  private async listTournaments(eventId: string): Promise<TournamentRow[]> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, weapon')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of tournaments', error);
    return (data ?? []) as TournamentRow[];
  }

  private async listPhases(tournamentIds: string[]): Promise<PhaseRow[]> {
    if (tournamentIds.length === 0) return [];
    const { data, error } = await this.supabase.service
      .from('phases')
      .select('id, tournament_id, round')
      .in('tournament_id', tournamentIds)
      .eq('type', 'pool');
    if (error) throw databaseFailed('the read of phases', error);
    return (data ?? []) as PhaseRow[];
  }

  private async listPools(
    phaseIds: string[],
    phaseById: Map<string, PhaseRow>,
    tournamentById: Map<string, TournamentRow>,
  ): Promise<DraftBoardUnit[]> {
    if (phaseIds.length === 0) return [];
    const { data, error } = await this.supabase.service
      .from('pools')
      .select(
        'id, phase_id, name, tier, sort_order, pool_members(registration_id, team_id, registrations(id, person_id, persons(id, global_person_id, given_name, family_name, club_id, clubs(name))), teams(id, name, color, logo_url)), matches(id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status)',
      )
      .in('phase_id', phaseIds)
      .order('sort_order', { ascending: true });
    if (error) throw databaseFailed('the read of pools', error);

    return ((data ?? []) as unknown as PoolRow[]).map((pool) => {
      const matches = pool.matches ?? [];
      const phase = phaseById.get(pool.phase_id);
      const tournament = phase ? tournamentById.get(phase.tournament_id) : undefined;
      const liceId = matches.find((m) => m.lice_id)?.lice_id ?? null;
      const members = (pool.pool_members ?? []).map((member) => this.boardSeat(pool.id, member));

      return {
        id: pool.id,
        name: pool.name,
        tournamentId: tournament?.id ?? '',
        tournamentName: tournament?.name ?? '',
        poolRound: phase?.round ?? 1,
        poolTier: pool.tier ?? null,
        liceId,
        members,
        matches: matches.map((match) => ({
          id: match.id,
          scheduledAt: match.scheduled_at,
          phaseId: match.phase_id,
          plannedDurationOverrideMinutes: match.planned_duration_override_minutes,
          liceId: match.lice_id,
          redRegistrationId: match.red_registration_id,
          blueRegistrationId: match.blue_registration_id,
          redTeamId: match.red_team_id,
          blueTeamId: match.blue_team_id,
          status: match.status,
        })),
        roleSlots: [],
      };
    });
  }

  /** One seat of a Pool as the board lists it: a Fighter, or a team with no Person. */
  private boardSeat(poolId: string, member: PoolMemberRow): AssignmentBoardPool['members'][number] {
    const registration = this.firstRelation(member.registrations);
    const person = this.firstRelation(registration?.persons);
    const label = sideLabel(
      registration && {
        id: registration.id,
        persons: person && { ...person, clubs: this.firstRelation(person.clubs) },
      },
      this.firstRelation(member.teams),
    );
    // A seat holds a Registration or a team (`pool_members_one_entrant`, 0282).
    if (label.id === null) throw new Error(`A seat of Pool ${poolId} names no entrant`);
    return {
      sideId: label.id,
      kind: label.kind,
      registrationId: member.registration_id,
      // Rule 8 reads a seat's person through the one checker (`event-commitments.ts`), which
      // compares it with the referee candidate's `personId`, sourced from
      // `event_referees.person_id` — a `global_persons.id`. Projecting the event-scoped
      // `persons.id` here would cross two unrelated UUID spaces and silently never match (the
      // Denis-Allaume bug). A team's seat is not a person: its members come from the team map.
      personId: person?.global_person_id ?? null,
      personName: label.name,
      clubLabel: label.club?.name ?? null,
      colour: label.colour,
      logoUrl: label.logoUrl,
    };
  }

  private async listCandidates(eventId: string): Promise<AssignmentBoardCandidate[]> {
    // Post-0063: event_referees keys on person_id only. userId on the
    // returned candidate is a derived display field, resolved here once via
    // global_persons.claimed_by_user_id.
    const { data: refRows, error: refError } = await this.supabase.service
      .from('event_referees')
      .select('person_id')
      .eq('event_id', eventId);
    if (refError) throw databaseFailed('the read of event_referees', refError);
    const eventReferees = (refRows ?? []) as EventRefereeRow[];
    if (eventReferees.length === 0) return [];

    const personIds = eventReferees.map((r) => r.person_id);

    const qualificationsByPerson = new Map<
      string,
      Array<{ role: string; rating: number | null }>
    >();
    const { data: qualRows, error: qualError } = await this.supabase.service
      .from('referee_qualifications')
      .select('person_id, role, rating')
      .eq('event_id', eventId)
      .eq('active', true)
      .in('person_id', personIds);
    if (qualError) throw databaseFailed('the read of referee_qualifications', qualError);
    for (const q of (qualRows ?? []) as QualificationRow[]) {
      const list = qualificationsByPerson.get(q.person_id) ?? [];
      list.push({ role: q.role, rating: q.rating ?? null });
      qualificationsByPerson.set(q.person_id, list);
    }

    const gpById = new Map<
      string,
      {
        id: string;
        claimed_by_user_id: string | null;
        given_name: string;
        family_name: string;
        club_id: string | null;
      }
    >();
    const { data: gpRows } = await this.supabase.service
      .from('global_persons')
      .select('id, claimed_by_user_id, given_name, family_name, club_id')
      .in('id', personIds);
    for (const gp of (gpRows ?? []) as Array<{
      id: string;
      claimed_by_user_id: string | null;
      given_name: string;
      family_name: string;
      club_id: string | null;
    }>) {
      gpById.set(gp.id, gp);
    }

    const clubIds = Array.from(
      new Set(
        Array.from(gpById.values())
          .map((gp) => gp.club_id)
          .filter((id): id is string => !!id),
      ),
    );
    let clubsById = new Map<string, string>();
    if (clubIds.length > 0) {
      const { data: clubsData } = await this.supabase.service
        .from('clubs')
        .select('id, name')
        .in('id', clubIds);
      clubsById = new Map(
        ((clubsData ?? []) as Array<{ id: string; name: string | null }>)
          .filter((c) => c.name !== null)
          .map((c) => [c.id, c.name as string]),
      );
    }

    return eventReferees.map((referee): AssignmentBoardCandidate => {
      const gp = gpById.get(referee.person_id) ?? null;
      // Blank when no name is known: the page words it (`nameOrUnknown`), never the id.
      const name = gp ? `${gp.given_name} ${gp.family_name}`.trim() : '';
      return {
        personId: referee.person_id,
        userId: gp?.claimed_by_user_id ?? null,
        displayName: name,
        clubLabel: gp?.club_id ? (clubsById.get(gp.club_id) ?? null) : null,
        qualifications: qualificationsByPerson.get(referee.person_id) ?? [],
      };
    });
  }

  private async listRegistrations(tournamentIds: string[]): Promise<RegistrationRow[]> {
    if (tournamentIds.length === 0) return [];
    // Every page (ruling 1138): past the 1000-row cut, a Fighter would look free to referee.
    type Raw = {
      id: string;
      person_id: string;
      tournament_id: string;
      persons?:
        { global_person_id: string | null } | Array<{ global_person_id: string | null }> | null;
    };
    const rows = await readEveryRowOfListOrFault<Raw>(
      'the read of registrations',
      tournamentIds,
      (piece) =>
        this.supabase.service
          .from('registrations')
          .select('id, person_id, tournament_id, persons(global_person_id)')
          .in('tournament_id', piece)
          .in('status', ['registered', 'checked_in']),
    );
    return rows.map((row) => {
      const person = this.firstRelation(row.persons);
      return {
        id: row.id,
        person_id: row.person_id,
        tournament_id: row.tournament_id,
        global_person_id: person?.global_person_id ?? null,
      };
    });
  }

  private async listAssignments(eventId: string): Promise<RefereeAssignmentRow[]> {
    // R4: include match-scoped (bracket) assignments alongside pool-scoped
    // ones. The board's roleSlot matcher looks them up by pool_id OR by
    // the synthetic match-id (via the pool's matchId field).
    // Every page (ruling 1138): a duty past the 1000-row cut would not exist for the checker, and
    // its referee could be booked twice at one time (hard rule 8).
    return readEveryRowOfListOrFault<RefereeAssignmentRow & Record<string, unknown>>(
      'the read of referee_assignments',
      ['pool', 'match'],
      (scopes) =>
        this.supabase.service
          .from('referee_assignments')
          .select('id, person_id, pool_id, match_id, role, status, auto_assigned, conflicts_jsonb')
          .eq('event_id', eventId)
          .in('scope_type', scopes),
    );
  }

  private async previewFromContext(
    context: Awaited<ReturnType<AssignmentBoardService['loadContext']>>,
  ) {
    // R3 + R4: feed the engine each unit's resolved slot list, the slice of its
    // kind (`slotsForKind`, the owner every screen reads). A unit whose
    // tournament has no Staffing config gets `slotDefinitions: undefined`,
    // which makes the engine fall back to LEGACY_DEFAULT_SLOTS.
    const poolSlots: RefereePoolSlot[] = context.pools.map((pool) => {
      const config = context.slotConfigByTournament.get(pool.tournamentId);
      const kind = pool.kind ?? 'pool';
      const slotDefinitions =
        config &&
        slotsForKind(config, kind).map((s) => ({
          index: s.index,
          displayName: s.displayName,
          allowedSkillIds: s.allowedSkillIds,
        }));
      return {
        poolId: pool.id,
        poolName: pool.name,
        label: unitLabel(pool),
        // The unit as the picker and Assign judge it; the engine adds each candidate's role.
        target: unitTarget(pool, '', context.clock),
        ...(slotDefinitions ? { slotDefinitions } : {}),
        ...(kind === 'finals' ? { isFinals: true } : {}),
      };
    });

    // Manually-assigned referees (auto_assigned=false) are FIXED: the engine won't
    // re-fill their slot, and their duties reach the checker with every other
    // commitment. Auto chips are wiped & regenerated, so they are neither. Both preview
    // (dry-run) and apply flow through here, so they stay consistent.
    const priorAssignments = priorAssignmentsFromRows(context.assignments, context.pools);

    return assignRefereesWithPools(
      poolSlots,
      engineCandidates(context.candidates),
      {
        ratingBasedOrdering: context.ruleSettings.ratingBasedOrdering,
        workloadBalance: context.ruleSettings.workloadBalance,
      },
      {
        commitmentsByPerson: byPerson(this.keptCommitments(context)),
        availabilityOf: context.availability,
        switches: switchesOf(context.ruleSettings),
      },
      priorAssignments,
    );
  }

  /**
   * Every commitment in the Event except the auto rows an Apply replaces: judged with
   * them, a re-run would find each referee on top of their own last proposal.
   */
  private keptCommitments(context: BoardContext): RefereeCommitment[] {
    return buildCommitments({
      units: context.pools,
      clock: context.clock,
      personIdByRegistration: context.personIdByRegistration,
      personIdsByTeam: context.personIdsByTeam,
      assignments: context.assignments.filter((row) => !row.auto_assigned),
      sessions: context.sessions,
      poolBars: context.poolBars,
    });
  }

  /**
   * The engine asked the checker for every proposal, so one the checker refuses is an
   * engine bug: a plain Error (5xx), and nothing is deleted or written. Each proposal is
   * judged over the duties the run keeps and every other proposal — overlap, rest and two
   * roles are pairwise, and the cap then sees the day's total.
   */
  private assertEngineRowsFine(
    context: BoardContext,
    proposals: readonly RefereeAssignment[],
  ): void {
    const unitById = new Map(context.pools.map((u) => [u.id, u]));
    const rows = proposals.map((proposal, id) => {
      const unit = unitById.get(proposal.poolId);
      if (!unit)
        throw new Error(`Auto-assign proposed ${proposal.poolId}, which is not on the board`);
      const target = unitTarget(unit, proposal.role, context.clock);
      return { id, personId: proposal.personId, unit, target };
    });
    const proposed = rows.map((r) => dutyOn(r.target, r.personId, unitLabel(r.unit)));
    const verdicts = checkAssignments(
      rows,
      [...this.keptCommitments(context), ...proposed],
      context.availability,
      switchesOf(context.ruleSettings),
    );
    const refused = rows.flatMap((r) => {
      const verdict = verdicts.get(r.id)!;
      if (verdict.level === 'fine') return [];
      const codes = verdict.reasons.map((reason) => reason.code).join(', ');
      return [`${r.personId} on ${unitLabel(r.unit)} as ${r.target.role} (${codes})`];
    });
    if (refused.length > 0) {
      throw new Error(
        `Auto-assign proposed what the referee checker refuses: ${refused.join('; ')}`,
      );
    }
  }

  /**
   * The candidates of one slot, sorted by the checker's verdict (ADR-016): Fine is
   * recommended, Discouraged is amber (assignable after confirming), Impossible — or no
   * skill this slot allows — is greyed out. Every reason goes with it, by code and name.
   */
  private pickerGroups(
    context: BoardContext,
    unit: AssignmentBoardPool,
    { allowed, others }: { allowed: readonly string[]; others: OtherPlaces },
    only?: ReadonlySet<string>,
  ): PickerGroups {
    const { day } = unitTarget(unit, '', context.clock);
    const groups: PickerGroups = {
      recommended: [],
      warning: [],
      blocked: [],
    };
    for (const person of context.candidates) {
      const candidate: PickerCandidate = {
        ...person,
        boutsThatDay:
          day === null
            ? null
            : boutsOnDay(context.commitmentsByPerson.get(person.personId) ?? [], day),
      };
      // The first role of the place they have: the one an Assign sends (`roleFor`, web-admin).
      const skill = allowed.find((id) => candidate.qualifications.some((q) => q.role === id));
      const verdict = this.crewVerdict(
        context,
        unit,
        skill ?? allowed[0]!,
        candidate.personId,
        only,
      );
      const reasons: PickerReason[] = verdict.reasons.map((r) => ({
        code: r.code,
        label: r.against?.label ?? '',
      }));
      const bouts = crewBouts(unit, fightsOf(context, candidate.personId), only);
      const seat = seatRefusal(others, candidate.personId, skill, bouts);
      if (seat || verdict.level === 'impossible') {
        groups.blocked.push({ ...candidate, reasons: seat ? [seat, ...reasons] : reasons });
      } else if (verdict.level === 'discouraged') {
        groups.warning.push({ ...candidate, reasons });
      } else {
        groups.recommended.push(candidate);
      }
    }
    return groups;
  }

  /** What an incomplete place offers beside its whole (`boutsToFill`); nothing on any other. */
  private emptyBoutsOffer(
    context: BoardContext,
    unit: AssignmentBoardPool,
    asked: { allowed: readonly string[]; others: OtherPlaces },
    place: readonly PlaceHolder[],
  ): Pick<AssignmentBoardPool['roleSlots'][number], 'emptyBouts'> {
    const empty = boutsToFill(unit, place);
    if (empty.length === 0) return {};
    const candidates = this.pickerGroups(context, unit, asked, new Set(empty));
    return { emptyBouts: { count: empty.length, candidates } };
  }

  private buildBoard(
    context: Awaited<ReturnType<AssignmentBoardService['loadContext']>>,
    preview: AssignmentResult,
  ): AssignmentBoard {
    // R6: candidates may have a null userId (unclaimed). The engine
    // keys on whichever id is set, so do the same here.
    // Post-0063: candidates + persisted rows + engine output all key on personId.
    const candidateByPersonId = new Map<string, AssignmentBoardCandidate>();
    for (const candidate of context.candidates) {
      candidateByPersonId.set(candidate.personId, candidate);
    }
    const dutiesByUnit = new Map<string, RefereeAssignmentRow[]>();
    for (const duty of context.assignments) {
      const unitId = context.unitOf(duty)?.id;
      if (!unitId) continue;
      const duties = dutiesByUnit.get(unitId) ?? [];
      duties.push(duty);
      dutiesByUnit.set(unitId, duties);
    }
    // R3: the engine's RefereeAssignment now carries `slotIndex`, so key
    // preview lookups by `${poolId}:${slotIndex}` instead of `:role`. A
    // multi-skill slot would otherwise collide with a sibling slot that
    // shares the same primary role.
    const previewAssignmentByPoolSlot = new Map<string, RefereeAssignment>();
    for (const assignment of preview.assignments) {
      previewAssignmentByPoolSlot.set(`${assignment.poolId}:${assignment.slotIndex}`, assignment);
    }
    const missingByPoolSlot = new Map<string, string[]>();
    for (const missing of preview.missing) {
      missingByPoolSlot.set(`${missing.poolId}:${missing.slotIndex}`, missing.rejectionReasons);
    }

    // R2 + R4: roleSlots come from the resolved Staffing config per
    // tournament, selecting `pool`/`bracket`/`finals` based on the
    // pool's R4 `kind`. The legacy 3-role default still kicks in when
    // no Staffing rows exist (HARD_CODED_DEFAULT_SLOTS in staffing.service).
    const pools = context.pools.map((pool) => {
      const slotConfig = context.slotConfigByTournament.get(pool.tournamentId);
      const kind = pool.kind ?? 'pool';
      const slots = slotsForKind(slotConfig, kind);
      const duties = dutiesByUnit.get(pool.id) ?? [];
      const places = placesOf(pool, slots, duties);

      return {
        ...pool,
        boutCount: boutsOfUnit(pool).length,
        ...(everyBoutStarted(pool) ? { everyBoutStarted: true as const } : {}),
        ...(kind === 'swiss'
          ? { boutCrews: namedCrews(crewByBout(pool, duties), candidateByPersonId) }
          : {}),
        roleSlots: slots.map((slot) => {
          const allowed = slot.allowedSkillIds;
          const primaryRole = allowed[0]!;

          // Who holds the place, on the whole unit or bout by bout (`unit-places.ts`).
          const place = places.get(slot.index) ?? [];
          const others = otherPlacesOf(pool, slots, duties, slot.index);
          const persisted = place[0]?.rows[0];
          // R3: preview lookup is now slot-indexed (not role-indexed) so
          // multi-skill slots resolve correctly even when several slots
          // share a primary role.
          const previewAssignment = previewAssignmentByPoolSlot.get(`${pool.id}:${slot.index}`);
          const personId = persisted?.person_id ?? previewAssignment?.personId;
          const assignedCandidate = personId ? candidateByPersonId.get(personId) : undefined;

          return {
            slotIndex: slot.index,
            displayName: slot.displayName,
            allowedSkillIds: allowed,
            role: primaryRole,
            assignment:
              personId && (persisted || assignedCandidate)
                ? {
                    id: persisted?.id ?? `${pool.id}:${primaryRole}:preview`,
                    userId: assignedCandidate?.userId ?? null,
                    personId,
                    // Blank for somebody off the referee list: the page words it.
                    displayName: assignedCandidate?.displayName ?? '',
                    status: persisted?.status ?? 'preview',
                    autoAssigned: persisted?.auto_assigned ?? true,
                    // Proposal = engine output with no matching
                    // persisted row. The UI uses this to render
                    // dashed chips with a "Proposed" badge.
                    isProposal: !persisted,
                  }
                : null,
            holders: place.map((holder) => ({
              personId: holder.personId,
              displayName: candidateByPersonId.get(holder.personId)?.displayName ?? '',
              bouts: holder.matchIds.length,
            })),
            boutsHeld: new Set(place.flatMap((holder) => holder.matchIds)).size,
            ...(others.alsoLeave.length > 0
              ? {
                  alsoLeave: others.alsoLeave.map(({ personId: leaving, role, slotIndex }) => ({
                    displayName: candidateByPersonId.get(leaving)?.displayName ?? '',
                    role,
                    slotIndex,
                  })),
                }
              : {}),
            missingReasons: missingByPoolSlot.get(`${pool.id}:${slot.index}`) ?? [],
            candidates: this.pickerGroups(context, pool, { allowed, others }),
            ...this.emptyBoutsOffer(context, pool, { allowed, others }, place),
          };
        }),
      };
    });

    // Dedup the skill_ids surfaced anywhere in this board so the
    // (legacy) `board.roles` field stays meaningful for callers that
    // haven't migrated to reading per-pool slots yet.
    const allRolesSet = new Set<string>();
    for (const pool of pools) {
      for (const slot of pool.roleSlots) {
        for (const sid of slot.allowedSkillIds) allRolesSet.add(sid);
      }
    }

    // The verdicts on the *current* assignments: the checker's, as every screen reads them.
    const conflicts = this.judgeExisting(context);
    // "Not enough referees at this time" is about the slate, never a person (ADR-016).
    const capacityWarnings = context.ruleSettings.enableCapacityRule
      ? detectConcurrencyShortage(
          slatePools(
            context.pools,
            context,
            (unit) =>
              slotsForKind(
                context.slotConfigByTournament.get(unit.tournamentId),
                unit.kind ?? 'pool',
              ).length,
          ),
          context.candidates.map((c) => ({
            personId: c.personId,
            roles: c.qualifications.map((q) => q.role),
            availability: context.availability(c.personId),
          })),
          context.clock.dayOf,
        )
      : [];
    const deadEndSlots: AssignmentBoard['deadEndSlots'] = [];
    for (const pool of pools) {
      if (pool.everyBoutStarted) continue;
      for (const slot of pool.roleSlots) {
        if (!slot.assignment && slot.candidates.recommended.length === 0) {
          deadEndSlots.push({ poolId: pool.id, poolName: pool.name, role: slot.role });
        }
      }
    }

    return {
      roles: Array.from(allRolesSet),
      pools: pools.filter((pool) => pool.scheduledStart !== null),
      unscheduledPools: pools.filter((pool) => pool.scheduledStart === null),
      candidates: context.candidates,
      missingSlots: preview.missing.map((missing) => ({
        poolId: missing.poolId,
        poolName: missing.poolName,
        role: missing.role,
        reasons: missing.rejectionReasons,
      })),
      locked: context.locked,
      conflicts,
      capacityWarnings,
      deadEndSlots,
    };
  }

  private async persistAssignments(
    eventId: string,
    context: Awaited<ReturnType<AssignmentBoardService['loadContext']>>,
    assignments: RefereeAssignment[],
  ) {
    // Scoped to the units this run actually covers, not to the whole event.
    //
    // The lock check and this delete disagreed about scope, and the delete was
    // the wider one: `context.locked` comes from `listAssignments`, which
    // filters `scope_type IN ('pool','match')`, while an `event_id +
    // auto_assigned` sweep reaches every scope there is. A lice-scoped row is
    // invisible to the check and reachable by the delete. Nothing writes those
    // rows today — only compensation.service.ts reads them — so this is latent
    // rather than live, but the asymmetry is the bug shape, not the symptom.
    //
    // Narrowing to the run's own pools and matches makes the two agree by
    // construction: `referee_assignments_scope_check` (migration 0091) forces
    // pool_id and match_id NULL on a lice-scoped row, so it can never again be
    // caught by a sweep that cannot see it.
    const poolIds: string[] = [];
    const matchIds: string[] = [];
    for (const pool of context.pools) {
      if (isMatchScopedKind(pool.kind ?? 'pool')) matchIds.push(...(pool.matchIds ?? []));
      else poolIds.push(pool.id);
    }

    // Nothing placeable means nothing to replace. Returning here also closes a
    // standing hazard: the `rows.length === 0` guard below used to fire AFTER
    // the delete had already run, so a run that produced no assignments wiped
    // the event's auto-assigned rows and put nothing back.
    if (poolIds.length === 0 && matchIds.length === 0) return;

    // Ids come from our own tables, so they need no escaping — but an empty
    // `in.()` list is a PostgREST syntax error, hence the three shapes.
    let query = this.supabase.service
      .from('referee_assignments')
      .delete()
      .eq('event_id', eventId)
      .eq('auto_assigned', true);
    if (poolIds.length > 0 && matchIds.length > 0) {
      query = query.or(`pool_id.in.(${poolIds.join(',')}),match_id.in.(${matchIds.join(',')})`);
    } else if (poolIds.length > 0) {
      query = query.in('pool_id', poolIds);
    } else {
      query = query.in('match_id', matchIds);
    }
    const { error: deleteError } = await query;
    if (deleteError) throw databaseFailed('the write of referee_assignments', deleteError);

    // Post-0063: assignments + candidates key on personId. The engine
    // populates RefereeAssignment.personId directly; we just look up the
    // candidate (for membership validation) and write person_id on the row.
    const candidateByPersonId = new Map<string, AssignmentBoardCandidate>();
    for (const candidate of context.candidates) {
      candidateByPersonId.set(candidate.personId, candidate);
    }
    // R4: assignments may target a real pool or a synthetic unit (a bracket
    // match, or a Swiss round × piste). scope_type + pool_id/match_id mirror
    // that distinction.
    //
    // A synthetic unit fans out to ONE ROW PER MATCH. `scope_type='lice'` is
    // not an option even though a Swiss round-piste looks session-shaped:
    // qualifications.service.ts deliberately excludes lice-scoped rows from
    // workload counts ("a full session, not a determinate match list"), so
    // every Swiss duty would vanish from referee stats and compensation.
    const rows = assignments.flatMap<RefereeAssignmentInsert>((assignment) => {
      const candidate = candidateByPersonId.get(assignment.personId);
      const pool = context.pools.find((p) => p.id === assignment.poolId);
      if (!candidate || !pool) return [];
      const base = {
        event_id: eventId,
        person_id: candidate.personId,
        // CHECK referee_assignments_scope_check (migration 0091)
        // requires lice_id IS NULL for both 'pool' and 'match'
        // scopes; lice_id is reserved for the 'lice' scope, which
        // this code path never constructs. Writing pool.liceId here
        // (a denormalised convenience of where the pool is
        // anchored) fails the constraint and 400s the INSERT.
        lice_id: null,
        role: assignment.role,
        auto_assigned: true,
        status: 'assigned',
        conflicts_jsonb: [],
      } satisfies Omit<RefereeAssignmentInsert, 'scope_type' | 'pool_id' | 'match_id'>;
      if (!isMatchScopedKind(pool.kind ?? 'pool')) {
        return [{ ...base, scope_type: 'pool', pool_id: assignment.poolId, match_id: null }];
      }
      return (pool.matchIds ?? []).map((matchId) => ({
        ...base,
        scope_type: 'match',
        pool_id: null,
        match_id: matchId,
      }));
    });

    if (rows.length === 0) return;

    const { error } = await this.supabase.service.from('referee_assignments').insert(rows);
    if (error) throw databaseFailed('the write of referee_assignments', error);
  }

  private firstRelation<T>(value: T | T[] | null | undefined): T | null {
    if (Array.isArray(value)) return value[0] ?? null;
    return value ?? null;
  }

  private formatName(
    person?: {
      given_name?: string | null;
      family_name?: string | null;
    } | null,
  ) {
    if (!person) return '';
    return `${person.given_name ?? ''} ${person.family_name ?? ''}`.trim();
  }
}

/** What `loadContext` hands every board read: loaded once per request. */
type BoardContext = Awaited<ReturnType<AssignmentBoardService['loadContext']>>;

/** The bouts `personId` fights in the Event, hers or her team's. */
const fightsOf = (context: BoardContext, personId: string): ReadonlySet<string> =>
  context.fightsByPerson.get(personId) ?? new Set();

/** The places of a unit under its Tournament's staffing. */
const slotsOf = (context: BoardContext, unit: AssignmentBoardPool): ResolvedSlot[] =>
  slotsForKind(context.slotConfigByTournament.get(unit.tournamentId), unit.kind ?? 'pool');

/** The duties that sit on a unit: on its whole Pool, or on one of its bouts. */
const dutiesOn = (context: BoardContext, unit: AssignmentBoardPool): RefereeAssignmentRow[] =>
  context.assignments.filter((row) => context.unitOf(row)?.id === unit.id);

/** Whether she holds the role in another place, on the bouts a write of the unit would cover. */
const heldElsewhere = (
  others: OtherPlaces,
  personId: string,
  role: string,
  { free, own, started }: CrewBouts,
): boolean =>
  // With only her own or started bouts left, the write has a refusal of its own.
  (free.length > 0 || own.length + started.length === 0) && others.has(personId, role, free);

/** Why the place itself refuses her, whatever the checker says; null when it does not. */
function seatRefusal(
  others: OtherPlaces,
  personId: string,
  skill: string | undefined,
  bouts: CrewBouts,
): PickerReason | null {
  if (!skill) return { code: 'missing_qualification', label: '' };
  return heldElsewhere(others, personId, skill, bouts) ? { code: 'other_place', label: '' } : null;
}

/** What an Assign on a whole place writes: whom it replaces, and the other roles they leave there. */
function placeAsked(
  context: BoardContext,
  unit: AssignmentBoardPool,
  { slotIndex, role, replaces }: ManualAssignmentDto,
): Pick<PoolRoleWrite, 'replaces' | 'otherRoles' | 'others'> {
  if (slotIndex === undefined) return replaces ? { replaces } : {};
  const slots = slotsOf(context, unit);
  const duties = dutiesOn(context, unit);
  const others = otherPlacesOf(unit, slots, duties, slotIndex);
  if (!replaces) return { others };
  const asked = { slotIndex, role, people: replaces };
  return { others, replaces, otherRoles: otherRolesHeld(unit, slots, duties, asked) };
}

/**
 * What an Assign on the empty bouts of a place writes: the bouts nobody holds there as the board is
 * now, and nobody is replaced. 409 when the window would not ask any more (`boutsToFill`): somebody
 * came, they have started, or nobody holds the place now, so its "empty bouts" are the whole. A duty
 * that comes between this read and the write refuses it in the database, in any role of the place.
 */
function emptyBoutsAsked(
  context: BoardContext,
  unit: AssignmentBoardPool,
  { slotIndex, role }: ManualAssignmentDto,
): Pick<PoolRoleWrite, 'replaces' | 'otherRoles' | 'others' | 'only' | 'seenRowIds'> {
  const slots = slotsOf(context, unit);
  const slot = slots.find(({ index }) => index === slotIndex);
  if (!slot) throw new BadRequestException('The empty bouts of which place? slotIndex is required');
  const duties = dutiesOn(context, unit);
  const empty = boutsToFill(unit, placesOf(unit, slots, duties).get(slot.index) ?? []);
  if (empty.length === 0) throw refereePoolChanged();
  return {
    replaces: [],
    others: otherPlacesOf(unit, slots, duties, slot.index),
    otherRoles: slot.allowedSkillIds.filter((id) => id !== role),
    only: new Set(empty),
    seenRowIds: duties.map((duty) => duty.id),
  };
}

/** A real Pool of the board, never a bracket bout or a Swiss round; null when it holds no such one. */
const realPool = (context: BoardContext, poolId: string): AssignmentBoardPool | null =>
  context.pools.find((unit) => unit.id === poolId && (unit.kind ?? 'pool') === 'pool') ?? null;

/** Each bout's crew with the names of the referee list; blank for somebody who is not on it. */
const namedCrews = (
  crews: readonly BoutCrew[],
  candidateByPersonId: ReadonlyMap<string, AssignmentBoardCandidate>,
): NonNullable<AssignmentBoardPool['boutCrews']> =>
  crews.map((crew) => ({
    ...crew,
    referees: crew.referees.map((referee) => ({
      ...referee,
      refereeName: candidateByPersonId.get(referee.refereeId)?.displayName ?? '',
    })),
  }));

/**
 * The candidates as the engine reads them. R3: every qualification flows through, custom skill IDs
 * included; the engine itself decides which slots one matches.
 */
function engineCandidates(candidates: readonly AssignmentBoardCandidate[]): RefereeCandidate[] {
  return candidates.map((candidate) => ({
    personId: candidate.personId,
    personName: candidate.displayName,
    qualifications: candidate.qualifications.map((q) => ({
      role: q.role as RefereeRole,
      rating: q.rating,
    })),
  }));
}

/** One person's list each: the checker is asked about one person at a time. */
function byPerson(commitments: readonly RefereeCommitment[]): Map<string, RefereeCommitment[]> {
  const out = new Map<string, RefereeCommitment[]>();
  for (const c of commitments) {
    const list = out.get(c.personId) ?? [];
    list.push(c);
    out.set(c.personId, list);
  }
  return out;
}
