import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import {
  buildRoundCode,
  bracketCodeConfig,
  roundCodeFromMatchRow,
  ROUND_CODE_EMBEDS,
} from '../matches/round-code.helper';
import { fetchRefereeAssignmentIndex } from '../matches/referee-assignment-index';
import { resolveMatchReferees } from '../matches/resolve-match-referees';
import {
  boutSideLabels,
  sideNamesAndColours,
  TEAM_SIDE_EMBEDS,
  type BoutSideEmbeds,
} from '../matches/bout-side-labels';
import { sideKey } from '@myclash/types/side-key';
import { seatWeaponsField } from '@myclash/types/seat-weapons';
import { decisionsToAcknowledge } from '../matches/decision-record';
import { LIST_BOARD_ROUNDS, LIST_BOARD_RULES } from '../matches/list-board';
import {
  LICE_MATCH_SELECT,
  LICE_MATCH_STATUSES,
  compareLiceMatchOrder,
  mapLiceMatchRow,
  type LiceMatchesPayload,
} from './lice-matches';
import { liceBouts } from './lice-bouts';
import { presentedBoutOnLice } from './presented-bout';
import {
  bracketToken,
  DEFAULT_MATCH_FORMAT_CONFIG,
  isWeakPin,
  parseStaffRole,
  roleAtLeast,
  isLiveStatus,
} from '@myclash/types';
import type { PhaseType, StaffRole } from '@myclash/types';
import { getEffectiveBestOf } from '@myclash/rulesets';
import { boutMatchFormat, shownRulesetOf } from '../matches/match-summaries';
import { onPisteOfBout } from '../matches/on-piste-read';
import { displayPresentationOf } from '../presentation/presentable-bout';
import type { Ruleset } from '@myclash/rulesets';
import type { FastifyRequest } from 'fastify';
import {
  eventHidesFromPublic,
  isInsider,
  onlyPublicTournaments,
  seesHiddenOnLice,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { isPublicEvent } from '../../common/auth/event-read-gate';
import { getStaffSession, staffSessionVerdict } from '../../common/auth/identity';
import { readPlatformTier } from '../../common/auth/platform-role';
import { eventZone, unknownZoneWarning } from '../../common/event-clock';
import { eventOpenWindow, hasClosed } from '../../common/event-open-window';
import { isOver } from '../../common/live-status';
import { pisteDayAt } from '../../common/piste-day';
import { OrganizationsService } from '../organizations/organizations.service';
import { PhasesService } from '../phases/phases.service';
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { SupabaseService } from '../supabase/supabase.service';
import { StaffJwtService } from './staff-jwt.service';
import {
  assembleBoardRows,
  boardLengthInput,
  countTabletsByLice,
  resolveBoardReferees,
  TABLET_PRESENCE_MS,
  type AssembleInput,
  type BoardAccountInput,
  type RawBoardLice,
  type RawBoardMatch,
  type RawCompletedMatch,
} from './live-board';
import { buildBoardAccounts, canScore } from './board-accounts';
import type { LiveBoardPayload, LiveBoardProgress } from './live-board-payload';
import { resolveMatchLengths } from '../schedule/match-lengths';
import {
  boardPresenting,
  dayOfBout,
  nextAfter,
  pisteBoard,
  readStartedAndOver,
} from '../schedule/piste-next';
import { normalizeTournamentLockConfig } from '../events/tournament-config';
import type {
  CreateStaffAccountDto,
  ResetStaffPinDto,
  SetLiceScorerDto,
  SetStaffLicesDto,
  StaffCallDto,
  StaffHeartbeatDto,
  StaffLoginDto,
  UpdateStaffAccountDto,
} from './dto';
import { assertLicesBelongToEvent } from '../lices/lices-in-event';
import { entryNotFound, matchNotFound } from '../matches/pad-refusals';
import { normalizeStaffUsername } from './normalize-username';
import {
  eventNotOpenForStaff,
  isGranted,
  mayScore,
  organizerSessionRequired,
  staffAccountDisabled,
  staffRoleNotAllowed,
} from './scoring-refusals';
import {
  databaseFailed,
  isUniqueViolation,
  reportDatabaseFault,
} from '../../common/database-failed';

const scrypt = promisify(scryptCallback);
export const STAFF_COOKIE_NAME = 'mc_staff';

/**
 * A piste name as the public URL and the stored row are compared — both sides
 * through here, so neither can fold one way while the other folds another.
 * See `getPublicLiceCurrent`, its only caller.
 */
const foldLiceName = (name: string): string => name.trim().toLowerCase();

export interface ScoringActor {
  userId?: string;
  staffAccountId?: string;
  canOverrideLocked?: boolean;
  /**
   * A super admin on an over Event (ruling 251): the one who corrects it, with
   * or without a role in the club. A handler that asks the club's role again
   * skips that for this actor; the over-Event guard still asks the tier.
   */
  correctsOverEvent?: boolean;
  /**
   * May undo a result even though a later bout has already been fought, which
   * discards that bout's score and puts it back on the schedule.
   *
   * Deliberately NOT `canOverrideLocked`. That flag means "may edit past the
   * lock" and `authorizeMatchUnlock` hands it to a pad staff token whenever the
   * tournament's auto-lock is disabled — a reasonable rule for reopening your
   * own bout, and the wrong authority for throwing away someone else's result.
   * Granted only by `authorizeMatchOrganizer`: a logged-in user holding editor,
   * admin or owner on the match's organization.
   */
  canDiscardDependentResults?: boolean;
}

/** The Tournament a bout's `phases` embed hands to `getMatchContext`, with its Event. */
type MatchTournamentRow = {
  id: string;
  event_id: string;
  lock_config_json: unknown;
  events: { organization_id: string; status: string };
};

type EventRow = {
  id: string;
  organization_id: string;
  slug: string;
  name: string;
  status: string;
  /** Read by the public piste screen: a test Event is hidden like a draft (ruling 101). */
  event_kind: string | null;
  /** Day 0 of the programme — the basis for which block is running now. */
  start_date: string | null;
  end_date: string;
  /** The Event's own clock: a sign-in lasts until it closes (ruling 155). */
  timezone: string;
};

type StaffAccountRow = {
  id: string;
  event_id: string;
  display_name: string;
  username: string;
  pin_hash: string;
  status: string;
  role: string;
};

/**
 * Roles allowed to run a piste with the scoring pad.
 *
 * A one-element list rather than a bare equality check so that widening it —
 * the day a head referee role appears — is an edit here and nowhere else, and
 * so `grep SCORING_ROLES` finds every gate at once.
 */
const SCORING_ROLES: readonly StaffRole[] = ['scoring'];

/**
 * What "who may score" answers once the Event is completed or archived.
 * `'leave-account-to-handler'` is for a correction (ruling 249): an account
 * reaches the handler, a pad's PIN session is refused as before.
 */
export type WhenEventOver = 'refuse' | 'leave-to-handler' | 'leave-account-to-handler';

/**
 * The ONLY fields the unauthenticated staff event picker exposes.
 *
 * This projection IS the security boundary. The endpoint has to be readable
 * before authentication — a volunteer cannot pick an event after signing in,
 * because staff usernames are unique per EVENT
 * (`idx_event_staff_accounts_event_username`), so there is nothing to
 * authenticate against until one is chosen. Everything the picker does not
 * strictly need is therefore left out rather than filtered later: no
 * organisation, no branding, no counts, no tournaments, no dates beyond the
 * start.
 *
 * `kind` and `status` are here on purpose, not by accident of copying the row:
 * a test or draft event must be VISIBLY marked, so a volunteer who signs into
 * the wrong one finds out on the login screen rather than after scanning ten
 * fighters into a dry run.
 */
export interface StaffPickerEvent {
  id: string;
  slug: string;
  name: string;
  startDate: string | null;
  status: string;
  kind: string;
}

/**
 * A hard cap on an unauthenticated list. Well above any real deployment's
 * count of simultaneously-staffed events, and low enough that the route can
 * never become a bulk export of the events table.
 */
const STAFF_PICKER_LIMIT = 50;

/** The six picker fields, built by hand: never a spread of the row. */
function pickerEventOf(row: Record<string, unknown>): StaffPickerEvent {
  return {
    id: row['id'] as string,
    slug: row['slug'] as string,
    name: row['name'] as string,
    startDate: (row['start_date'] as string | null) ?? null,
    status: row['status'] as string,
    kind: row['event_kind'] as string,
  };
}

/** Whose board of a piste `getCurrentForLiceId` reads. */
interface BoardReader {
  /**
   * Leaves out the bouts an outsider may not see; staff surfaces
   * see them all. Required, so a new public caller cannot forget it.
   */
  publicOnly: boolean;
  /**
   * The piste's TV: with no bout in play, it goes to the bout that is presented, wherever it is
   * planned (ruling 1840). The staff surfaces keep the first planned one.
   */
  presentedFirst?: true;
}

/** A prev/next match summary for the scoring pad's header tiles. */
export interface NeighborTile {
  id: string;
  matchNumberLabel: string | null;
  roundCode: string | null;
  /** The Fighter's or the team's name; null while the side is not known. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour name (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  /** A Fighter's club; a team has none. */
  redClub: string | null;
  blueClub: string | null;
}

/** The entries of a Match's sheet with a void of their own, by table, as a refusal names them. */
const SHEET_ENTRY = {
  match_penalties: 'Penalty',
  match_protests: 'Protest',
  match_score_corrections: 'Score correction',
} as const;

@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly jwt: StaffJwtService,
    // Value import, not `import type` — a type-only import erases the DI
    // metadata Nest needs to resolve this.
    private readonly phases: PhasesService,
    // The edition each bout of a piste carries to the pad. Absent, a bout
    // carries none, as a read of it that failed.
    @Optional() private readonly rulesets?: RulesetResolver,
  ) {}

  async listAccounts(eventId: string, userId: string) {
    await this.assertCanManageEventStaff(eventId, userId);
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .select(
        'id,event_id,display_name,username,status,role,disabled_at,last_login_at,created_at,updated_at',
      )
      .eq('event_id', eventId)
      .order('display_name', { ascending: true });
    if (error) throw databaseFailed('the read of event_staff_accounts', error);

    const assignments = await this.listAssignmentsForEvent(eventId);
    return (data ?? []).map((account) => ({
      ...account,
      liceIds: assignments
        .filter((assignment) => assignment.staff_account_id === account.id)
        .map((assignment) => assignment.lice_id),
    }));
  }

  async createAccount(eventId: string, dto: CreateStaffAccountDto, userId: string) {
    await this.assertCanManageEventStaff(eventId, userId);
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .insert({
        event_id: eventId,
        display_name: dto.displayName.trim(),
        username: normalizeStaffUsername(dto.username),
        pin_hash: await this.hashPin(dto.pin),
        pin_changed_at: new Date().toISOString(),
        status: 'active',
        // Omitted rather than defaulted here: the column's own DEFAULT 'scoring'
        // is the one owner of what a role-less staff account means, and writing
        // a second fallback in TypeScript is how the two drift apart.
        ...(dto.role === undefined ? {} : { role: dto.role }),
        created_by_user_id: userId,
      })
      .select('id,event_id,display_name,username,status,role,created_at,updated_at')
      .single();
    if (error) throw await this.createAccountError(error, eventId, dto.username);
    return { ...data, liceIds: [] };
  }

  /**
   * A username already on this event is a conflict, not a malformed request.
   *
   * Until this existed the insert's error went out verbatim as a 400, so an
   * organiser reusing a name read `duplicate key value violates unique
   * constraint "idx_event_staff_accounts_event_username"` — the index name
   * shipped to the browser, and the form had no code to branch on.
   *
   * The status is worth as much as the sentence: the account the organiser
   * wants may exist but be DISABLED. `idx_event_staff_accounts_event_username`
   * is not partial (`0018_event_staff_accounts.sql:22-23`), so a deactivated
   * volunteer keeps their username and collides with a row the active list does
   * not show. Re-enable is the answer there, and inventing a second name is not.
   *
   * That index is the table's one unique key, so the code alone says it.
   */
  private async createAccountError(
    error: { message: string; code?: string },
    eventId: string,
    username: string,
  ): Promise<Error> {
    if (!isUniqueViolation(error)) return this.staffAccountWriteError(error);

    // A lookup that fails or finds nothing must not mask the refusal: the
    // conflict is already proven by the constraint, and only the extra detail
    // is missing.
    const { data, error: readError } = await this.supabase.service
      .from('event_staff_accounts')
      .select('status')
      .eq('event_id', eventId)
      .eq('username', normalizeStaffUsername(username))
      .maybeSingle();
    if (readError)
      reportDatabaseFault('the read of event_staff_accounts', readError, 'staff/username-taken');

    return new ConflictException({
      code: 'staff_username_taken',
      message: `The username "${normalizeStaffUsername(username)}" is already used by a staff account on this event.`,
      ...(data?.status === undefined ? {} : { existingStatus: data.status }),
    });
  }

  async updateAccount(
    eventId: string,
    accountId: string,
    dto: UpdateStaffAccountDto,
    userId: string,
  ) {
    await this.assertCanManageEventStaff(eventId, userId);
    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.displayName !== undefined) updates['display_name'] = dto.displayName.trim();
    if (dto.username !== undefined) updates['username'] = normalizeStaffUsername(dto.username);
    if (dto.status !== undefined) {
      updates['status'] = dto.status;
      updates['disabled_at'] = dto.status === 'disabled' ? new Date().toISOString() : null;
      updates['disabled_by_user_id'] = dto.status === 'disabled' ? userId : null;
    }
    // Re-roling does NOT clear the account's Lice assignments. They are inert
    // for a desk or gear account — nothing reads them off the scoring path once
    // the role gate refuses it — and keeping them means moving an account back
    // to Scoring restores the pistes it had, instead of silently losing them.
    if (dto.role !== undefined) updates['role'] = dto.role;

    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .update(updates)
      .eq('event_id', eventId)
      .eq('id', accountId)
      .select(
        'id,event_id,display_name,username,status,role,disabled_at,last_login_at,created_at,updated_at',
      )
      .single();
    if (error) throw this.staffAccountWriteError(error);
    if (!data) throw new NotFoundException('Staff account not found');
    return data;
  }

  /** Ends every session signed in with the old PIN (`pin_changed_at`, ruling 1051). */
  async resetPin(eventId: string, accountId: string, dto: ResetStaffPinDto, userId: string) {
    await this.assertCanManageEventStaff(eventId, userId);
    const now = new Date().toISOString();
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .update({ pin_hash: await this.hashPin(dto.pin), pin_changed_at: now, updated_at: now })
      .eq('event_id', eventId)
      .eq('id', accountId)
      .select('id,event_id,display_name,username,status,updated_at')
      .single();
    if (error) throw this.staffAccountWriteError(error);
    if (!data) throw new NotFoundException('Staff account not found');
    return data;
  }

  /**
   * The right exception for a scoped write that read nothing back.
   *
   * `updateAccount` and `resetPin` both end `.eq(event_id).eq(id).select().single()`,
   * and `.single()` raises PGRST116 when the update matched no row. On these two
   * paths that means this event does not own that account — a 404. Reporting it
   * as a 400 carrying a PostgREST sentence tells the organiser their request was
   * malformed when it was simply about someone else's staff.
   *
   * The guard refused either way; only the status and the message were wrong.
   */
  private staffAccountWriteError(error: { message: string; code?: string }): Error {
    if (error.code === 'PGRST116') return new NotFoundException('Staff account not found');
    return databaseFailed('the write of event_staff_accounts', error);
  }

  async setLices(eventId: string, accountId: string, dto: SetStaffLicesDto, userId: string) {
    await this.assertCanManageEventStaff(eventId, userId);
    const account = await this.getAccountForEvent(eventId, accountId);
    await assertLicesBelongToEvent(this.supabase.service, eventId, dto.liceIds);

    const { error: deleteError } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .delete()
      .eq('staff_account_id', account.id);
    if (deleteError) throw databaseFailed('the write of event_staff_lice_assignments', deleteError);

    if (dto.liceIds.length > 0) {
      const { error } = await this.supabase.service.from('event_staff_lice_assignments').insert(
        dto.liceIds.map((liceId) => ({
          event_id: eventId,
          staff_account_id: account.id,
          lice_id: liceId,
        })),
      );
      if (error) throw databaseFailed('the write of event_staff_lice_assignments', error);
    }

    return { staffAccountId: account.id, liceIds: dto.liceIds };
  }

  /**
   * Put one scorer on one piste, from the Live board.
   *
   * The lice-centric counterpart to {@link setLices}, which is account-centric
   * and cannot express this: setting "piste 3's scorer is Marie" through it
   * means reading Marie's list, appending 3 and PUTting the union — a
   * read-modify-write with a lost-update race between two organizers — and it
   * still cannot remove the PREVIOUS scorer from piste 3 without a second call
   * against a different account.
   *
   * REPLACES every assignment on the lice. The board renders exactly one scorer
   * per piste (the most-recently-seen of those assigned), so leaving a second
   * assignment in place lets the displayed primary flip back on the next
   * heartbeat — display and DB have to agree. Co-scorers deliberately set from
   * the staff page are therefore dropped, so the removed ids come back in the
   * response for the caller to surface rather than swallow.
   *
   * The account is NOT removed from its other pistes: one scorer covering two
   * adjacent strips is normal at a small event, and reaching across to unassign
   * them elsewhere from a per-piste control is action at a distance.
   *
   * Gated on `scorekeeper`, matching getLiveBoard and acknowledgeAttention, NOT
   * on `editor` like setLices. Deliberate: someone who can already clear a
   * needs-attention flag and read every tablet's health is the person running
   * the pistes, and requiring `editor` would make the control useless to the
   * role the board exists for.
   */
  async setLiceScorer(
    req: FastifyRequest,
    eventId: string,
    liceId: string,
    dto: SetLiceScorerDto,
  ): Promise<{ liceId: string; staffAccountId: string | null; removedAccountIds: string[] }> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw new UnauthorizedException('Organizer session required');
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');
    await assertLicesBelongToEvent(this.supabase.service, eventId, [liceId]);

    const accountId = dto.staffAccountId;
    if (accountId) {
      const account = await this.getAccountForEvent(eventId, accountId);
      if (!canScore(account)) {
        throw new BadRequestException('This staff account cannot score: disabled, or another job');
      }
    }

    const { data: existing, error: readError } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .select('staff_account_id')
      .eq('event_id', eventId)
      .eq('lice_id', liceId);
    if (readError) throw databaseFailed('the read of event_staff_lice_assignments', readError);
    const removedAccountIds = (existing ?? [])
      .map((r) => (r as { staff_account_id: string }).staff_account_id)
      .filter((id) => id !== accountId);

    const { error: deleteError } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .delete()
      .eq('event_id', eventId)
      .eq('lice_id', liceId);
    if (deleteError) throw databaseFailed('the write of event_staff_lice_assignments', deleteError);

    if (accountId) {
      const { error } = await this.supabase.service
        .from('event_staff_lice_assignments')
        .insert({ event_id: eventId, staff_account_id: accountId, lice_id: liceId });
      if (error) throw databaseFailed('the write of event_staff_lice_assignments', error);
    }

    return { liceId, staffAccountId: accountId, removedAccountIds };
  }

  async login(dto: StaffLoginDto): Promise<{ token: string; expiresAt: Date; me: unknown }> {
    // The id wins when the caller has one (the picker always does): it is the
    // Event picked. See the eventId field's note in dto.ts.
    const event = dto.eventId
      ? await this.getEventById(dto.eventId)
      : await this.findEventBySlug(dto.eventSlugOrCode);

    // `pin_changed_at` in the same read as the hash: the token carries the value of the PIN it
    // was checked against, never of one a reset wrote since (ruling 1051).
    const { data: account, error } = await this.supabase.service
      .from('event_staff_accounts')
      .select('id,event_id,display_name,username,pin_hash,status,role,pin_changed_at')
      .eq('event_id', event.id)
      // Exact, never `ilike` (ruling 48): `_` and `%` in a typed name were
      // wildcards that reached another account. Every writer stores the
      // normalized form, so equality on it is case-insensitive by construction.
      .eq('username', normalizeStaffUsername(dto.username))
      .maybeSingle();
    if (error) throw databaseFailed('the read of event_staff_accounts', error);
    // Before the name, the "disabled" state and the PIN, as it always was: only the job is read
    // first, because a `photos` login outlives the Event's completion (ruling 437).
    this.assertEventOpenFor(
      event,
      account ? parseStaffRole((account as StaffAccountRow).role) : null,
    );
    this.assertPadsNotDone(event, parseStaffRole((account as StaffAccountRow | null)?.role));
    if (!account) throw new UnauthorizedException('Invalid staff credentials');

    const staff = account as StaffAccountRow & { pin_changed_at: string };
    if (staff.status !== 'active') throw new ForbiddenException('Staff account is disabled');
    const valid = await this.verifyPin(dto.pin, staff.pin_hash);
    if (!valid) throw new UnauthorizedException('Invalid staff credentials');

    const { error: loginError } = await this.supabase.service
      .from('event_staff_accounts')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', staff.id);
    // A date on the staff list never keeps a scorekeeper out.
    if (loginError)
      reportDatabaseFault('the write of event_staff_accounts', loginError, 'staff/login');

    const expiresAt = this.getStaffSessionExpiry(event);
    const token = this.jwt.sign(
      { sub: staff.id, event_id: event.id, type: 'staff', pca: staff.pin_changed_at },
      expiresAt,
    );
    return { token, expiresAt, me: await this.getMeForStaff(staff.id) };
  }

  /**
   * The Event completes by itself a day after its last one (UX U10); its pads are done at the hour they
   * always were, or a volunteer would sign in again and score while the results are checked. A draft
   * never completes by itself: a rehearsal keeps its pads whatever its dates.
   */
  private assertPadsNotDone(
    event: Parameters<typeof hasClosed>[0] & { status: string },
    job: StaffRole,
  ) {
    if (event.status !== 'draft' && job !== 'photos' && hasClosed(event)) {
      throw eventNotOpenForStaff();
    }
  }

  async getMe(req: FastifyRequest) {
    const staff = await this.requireStaffFromRequest(req);
    return this.getMeForStaff(staff.id);
  }

  /**
   * The staff session behind this request, gated on role — for other modules.
   *
   * The desk and the gear table live in their own modules but must resolve a
   * staff session exactly as the scoring routes do: same cookie, same JWT
   * verification, same disabled-account and Event-over checks, and the same
   * per-request read of `role` from the row. Exporting this rather than letting
   * each module re-derive it keeps one owner of what an mc_staff session means.
   *
   * Event-scoped by construction: the returned row carries `event_id`, and a
   * desk or gear account has no Lice assignment to scope it any further.
   */
  async requireStaffWithRole(
    req: FastifyRequest,
    allowedRoles: readonly StaffRole[],
  ): Promise<{ id: string; event_id: string; role: StaffRole }> {
    const staff = await this.requireStaffFromRequest(req, allowedRoles);
    return { id: staff.id, event_id: staff.event_id, role: parseStaffRole(staff.role) };
  }

  /**
   * Events a volunteer could actually sign into, for the login page's picker.
   *
   * Deliberately NOT `GET /events`. That route hard-excludes test events
   * (`events.service.ts`, "Test events never appear on public surfaces") and
   * defaults to published/running/completed, so drafts are invisible too — both
   * correct for a spectator surface and both wrong here, where a dry run and a
   * club night are exactly the events a volunteer needs to reach. Adding an
   * `includeTest` flag to that public route would have exposed test events to
   * everyone; a separate route with a narrower projection does not.
   *
   * Two filters carry the whole boundary:
   *
   *   1. `event_staff_accounts!inner` with `status = 'active'` — an event with
   *      nobody configured to sign in never appears, so an unstaffed draft
   *      stays invisible. The inner embed is a lateral join returning a nested
   *      array, NOT a row-multiplying join, so an event with six staff accounts
   *      is still one row (same shape as the weapon filter in listEvents).
   *   2. Status limited to those an mc_staff session can exist for
   *      (`assertEventOpenFor`): draft, published and running for every job;
   *      completed only where an active `photos` login exists (ruling 440),
   *      listed after the open ones, the newest first. Archived never: it
   *      would offer a door that cannot open.
   *
   * The embedded accounts are dropped in the mapping below. Nothing about a
   * staff account — not its count, not its usernames — reaches the response.
   */
  async listPickerEvents(): Promise<StaffPickerEvent[]> {
    const [open, ended] = await Promise.all([
      this.supabase.service
        .from('events')
        .select('id,slug,name,start_date,status,event_kind,event_staff_accounts!inner(id)')
        .eq('event_staff_accounts.status', 'active')
        .in('status', ['draft', 'published', 'running'])
        .order('start_date', { ascending: true, nullsFirst: false })
        .limit(STAFF_PICKER_LIMIT),
      this.supabase.service
        .from('events')
        .select('id,slug,name,start_date,status,event_kind,event_staff_accounts!inner(id)')
        .eq('event_staff_accounts.status', 'active')
        .eq('event_staff_accounts.role', 'photos')
        .eq('status', 'completed')
        .order('start_date', { ascending: false, nullsFirst: false })
        .limit(STAFF_PICKER_LIMIT),
    ]);
    if (open.error) throw databaseFailed('the read of events', open.error);
    if (ended.error) throw databaseFailed('the read of events', ended.error);

    return [...(open.data ?? []), ...(ended.data ?? [])]
      .slice(0, STAFF_PICKER_LIMIT)
      .map((row) => pickerEventOf(row as unknown as Record<string, unknown>));
  }

  async listAssignedLices(req: FastifyRequest) {
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES);
    return this.getAssignedLices(staff.id);
  }

  /**
   * Stamps the scoring tablet's sync-health metrics + last_seen_at onto the
   * caller's own staff account. Consumed by the organizer Live board
   * (getLiveBoard) to surface offline/backlogged scorers.
   *
   * Answers how many OTHER tablets checked in from the piste this pad has open
   * in the last minute (ruling 953): the pad warns its referee.
   */
  async recordHeartbeat(
    req: FastifyRequest,
    dto: StaffHeartbeatDto,
  ): Promise<{ ok: true; otherTablets: number }> {
    const staff = await this.requireStaffFromRequest(req);
    const receivedAt = new Date();
    // Signed, tablet-minus-server: positive = the tablet is running ahead.
    // Omitted when the tablet did not send its clock, so the column keeps
    // meaning "never measured" instead of being overwritten with a false 0.
    const skew =
      dto.clientNowMs === undefined
        ? {}
        : { clock_skew_ms: Math.trunc(dto.clientNowMs - receivedAt.getTime()) };
    const { error } = await this.supabase.service
      .from('event_staff_accounts')
      .update({
        last_seen_at: receivedAt.toISOString(),
        outbox_depth: dto.outboxDepth,
        oldest_pending_age_seconds: dto.oldestPendingAgeSec,
        rejected_count: dto.rejectedCount,
        ...skew,
      })
      .eq('event_id', staff.event_id)
      .eq('id', staff.id);
    if (error) throw databaseFailed('the write of event_staff_accounts', error);
    await this.recordDeviceSyncReport(String(staff.event_id), dto);
    return { ok: true, otherTablets: await this.countOtherTablets(String(staff.event_id), dto) };
  }

  /**
   * The other devices of the Event heard from on this pad's piste within
   * `TABLET_PRESENCE_MS`, by the server's real clock. Best-effort, as the
   * report: a failed count is none, logged, and never fails the check-in.
   */
  private async countOtherTablets(eventId: string, dto: StaffHeartbeatDto): Promise<number> {
    if (!dto.deviceId || !dto.liceId) return 0;
    const { count, error } = await this.supabase.service
      .from('scoring_device_sync_reports')
      .select('device_id', { count: 'exact', head: true })
      .eq('event_id', eventId)
      .eq('lice_id', dto.liceId)
      .neq('device_id', dto.deviceId)
      .gte('last_reported_at', new Date(Date.now() - TABLET_PRESENCE_MS).toISOString());
    if (error) {
      this.logger.warn(`other tablets count failed for event ${eventId}: ${error.message}`);
      return 0;
    }
    return count ?? 0;
  }

  /**
   * A referee's call from the pad: Medic, Head referee or Dispute (ruling 952).
   * Raises the "Needs attention" flag the Live board shows on the caller's piste
   * until an organiser acknowledges it (`acknowledgeAttention`). A second call
   * replaces the reason. The account and its Event come from the session.
   */
  async raiseAttention(req: FastifyRequest, dto: StaffCallDto): Promise<{ ok: true }> {
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES);
    const { error } = await this.supabase.service
      .from('event_staff_accounts')
      .update({ needs_attention: true, needs_attention_reason: dto.reason })
      .eq('event_id', staff.event_id)
      .eq('id', staff.id);
    if (error) throw databaseFailed('the write of event_staff_accounts', error);
    return { ok: true };
  }

  /**
   * The durable half of the heartbeat.
   *
   * `event_staff_accounts.rejected_count` above is a live gauge: overwritten
   * every 20s, carrying no reason, on a row that dies with the staff account.
   * This keeps a per-DEVICE high-water record instead, so a tablet that was
   * stuck at 14:00 and drained by 17:00 still shows that exchanges a referee
   * scored were refused — the fact a post-event report needs and the gauge has
   * already forgotten.
   *
   * Best-effort by design: telemetry must never fail a scoring request, so a
   * write error is logged rather than thrown. The event comes from the staff
   * SESSION, never the client.
   */
  private async recordDeviceSyncReport(eventId: string, dto: StaffHeartbeatDto): Promise<void> {
    if (!dto.deviceId) return;
    const { error } = await this.supabase.service.rpc('record_device_sync_report', {
      p_event_id: eventId,
      p_device_id: dto.deviceId,
      p_device_label: dto.deviceLabel ?? null,
      p_quarantined_count: dto.quarantinedCount ?? 0,
      p_reason_codes: dto.reasonCodes ?? [],
      p_oldest_quarantined_at: dto.oldestQuarantinedAt ?? null,
      p_lice_id: dto.liceId ?? null,
    });
    if (error) {
      this.logger.warn(`device sync report failed for event ${eventId}: ${error.message}`);
    }
  }

  async getAssignedLiceCurrent(req: FastifyRequest, liceId: string) {
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES);
    const assigned = await this.isLiceAssigned(staff.id, liceId);
    if (!assigned) throw new ForbiddenException('Staff account is not assigned to this Lice');
    return this.getCurrentForLiceId(liceId, { publicOnly: false });
  }

  /**
   * Live control-room board: one row per lice, carrying the current match's
   * server-derived score, the assigned scorer, tablet sync health, and the
   * scorer's needs-attention flag. Event-scoped (not match-scoped): resolve the
   * event's organization and require an org role, mirroring the scoring helpers.
   */
  async getLiveBoard(req: FastifyRequest, eventId: string): Promise<LiveBoardPayload> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw new UnauthorizedException('Organizer session required');
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');

    const { data: lices, error: liceErr } = await this.supabase.service
      .from('lices')
      // Inline literal, not a constant: the db-schema-conformance sweep only
      // reads select strings it can see at the call site, so hoisting one into
      // a named constant quietly drops every column in it from the gate. It is
      // `color_hex` — there is no `lices.color` column.
      .select('id,name,sort_order,location_label,color_hex,venues(id,name),venue_areas(id,name)')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (liceErr) throw databaseFailed('the read of lices', liceErr);
    const liceRows = (lices ?? []) as unknown as RawBoardLice[];
    const liceIds = liceRows.map((l) => l.id);

    const [input, decisions] = await Promise.all([
      this.loadLiveBoardInputs(eventId, liceIds),
      decisionsToAcknowledge(this.supabase.service, liceIds),
    ]);

    const rows = assembleBoardRows({
      lices: liceRows,
      matches: input.matches,
      recentCompleted: input.recentCompleted,
      accounts: input.accounts,
      assignments: input.assignments,
      refereesByMatchId: input.refereesByMatchId,
      plannedMinutesByMatchId: input.plannedMinutesByMatchId,
      tabletsByLiceId: input.tabletsByLiceId,
      decisions,
    });

    return {
      rows,
      progress: input.progress,
      accounts: buildBoardAccounts(input.accounts, input.assignments),
      eventSlug: event.slug,
    };
  }

  /**
   * Everything the board needs beyond the lices: one round of parallel queries,
   * then the bouts' planned lengths.
   *
   * The lices have to be awaited first (their ids scope five of these), but
   * nothing in the parallel round depends on anything else in it. The lengths
   * come last because they are resolved for the bouts that round returns: the
   * helper's own reads (the sheet, the phases, a bracket's rounds) run after it.
   */
  private async loadLiveBoardInputs(
    eventId: string,
    liceIds: string[],
  ): Promise<Omit<AssembleInput, 'lices' | 'decisions'> & { progress: LiveBoardProgress }> {
    const db = this.supabase.service;

    const [matchesRes, completedRes, accountsRes, assignments, refereeRows, progress, tabletsRes] =
      await Promise.all([
        this.queryBoardMatches(liceIds),
        this.queryCompletedTail(liceIds),
        this.queryBoardAccounts(eventId),
        this.listAssignmentsForEvent(eventId),
        fetchRefereeAssignmentIndex(db, eventId),
        this.countBoutProgress(eventId),
        this.queryRecentTablets(eventId),
      ]);

    if (matchesRes?.error) throw databaseFailed('the read of matches', matchesRes.error);
    if (completedRes?.error) throw databaseFailed('the read of matches', completedRes.error);
    if (accountsRes.error)
      throw databaseFailed('the read of event_staff_accounts', accountsRes.error);
    if (tabletsRes.error)
      throw databaseFailed('the read of scoring_device_sync_reports', tabletsRes.error);

    const matches = (matchesRes?.data ?? []) as unknown as RawBoardMatch[];

    return {
      matches,
      recentCompleted: (completedRes?.data ?? []) as unknown as RawCompletedMatch[],
      accounts: (accountsRes.data ?? []) as unknown as BoardAccountInput[],
      assignments: assignments.map((a) => ({
        staff_account_id: a.staff_account_id,
        lice_id: a.lice_id,
      })),
      refereesByMatchId: resolveBoardReferees(matches, liceIds, refereeRows),
      // Once for the whole board (ADR-018), after the bouts it measures.
      plannedMinutesByMatchId: await resolveMatchLengths(
        db,
        eventId,
        matches.map(boardLengthInput),
      ),
      tabletsByLiceId: countTabletsByLice(tabletsRes.data ?? []),
      progress,
    };
  }

  /** The devices of the Event heard from within `TABLET_PRESENCE_MS`, with their piste. */
  private queryRecentTablets(eventId: string) {
    return this.supabase.service
      .from('scoring_device_sync_reports')
      .select('lice_id')
      .eq('event_id', eventId)
      .gte('last_reported_at', new Date(Date.now() - TABLET_PRESENCE_MS).toISOString());
  }

  /** Every staff account on the event, with its tablet health metrics. */
  private queryBoardAccounts(eventId: string) {
    return this.supabase.service
      .from('event_staff_accounts')
      .select(
        'id,display_name,username,status,role,last_seen_at,outbox_depth,oldest_pending_age_seconds,rejected_count,clock_skew_ms,needs_attention,needs_attention_reason',
      )
      .eq('event_id', eventId);
  }

  /** The bouts occupying or queued on each piste. */
  private queryBoardMatches(liceIds: string[]) {
    if (liceIds.length === 0) return null;
    return (
      this.supabase.service
        .from('matches')
        // `pools(name)` hangs off matches.pool_id — `pools` has no event_id, so
        // the embed is the only route to a pool name here.
        // `phases(type,tournaments(name))` mirrors live-state.service.ts;
        // `config_json`, `weapon` and `sort_order` are the bout code's inputs.
        // Each bout's board (slice 6, call 44): its round wins, current duel and copy.
        .select(
          'id,lice_id,status,red_score,blue_score,match_number_label,scheduled_at,started_at,ended_at,pool_id,phase_id,planned_duration_override_minutes,' +
            `${LIST_BOARD_ROUNDS},${LIST_BOARD_RULES},` +
            'bracket_slots(round),swiss_rounds(round_number),pools(name,sort_order),phases(type,config_json,tournaments(name,weapon)),red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
            TEAM_SIDE_EMBEDS,
        )
        .in('lice_id', liceIds)
        .in('status', ['running', 'paused', 'scheduled'])
        // Single ORDER BY on purpose. The old query also ordered by `status`,
        // which sorts ALPHABETICALLY — 'completed' before 'paused' before
        // 'running' — so it was never the precedence it looked like. All status
        // precedence now lives in the pure, unit-tested assembleBoardRows.
        .order('scheduled_at', { ascending: true, nullsFirst: false })
    );
  }

  /**
   * The finished tail, bounded regardless of event size.
   *
   * Two per piste is ample to guarantee a `lastCompleted` for each, where
   * widening the main filter to `completed` would ship the whole day's card
   * every 7 seconds to every open tab.
   */
  private queryCompletedTail(liceIds: string[]) {
    if (liceIds.length === 0) return null;
    return (
      this.supabase.service
        .from('matches')
        // Only pickLastCompleted reads these, so the tail stays narrow — no
        // fighter embeds for bouts nobody is watching. The round joins stay:
        // they name the last bout by its code.
        .select(
          'id,lice_id,match_number_label,scheduled_at,ended_at,' +
            'phases(config_json,tournaments(weapon,name)),' +
            ROUND_CODE_EMBEDS,
        )
        .in('lice_id', liceIds)
        .eq('status', 'completed')
        .order('ended_at', { ascending: false, nullsFirst: false })
        .limit(liceIds.length * 2)
    );
  }

  /**
   * Bouts done vs bouts that count, event-wide.
   *
   * Two head-only counts: no rows cross the wire, and the answer stays exact on
   * an 800-bout event. Voided bouts are excluded from both sides — a cancelled
   * bout is not work remaining, so counting it would leave the board stuck
   * short of 100% all day.
   *
   * `matches` has NO event_id column. The only route from a match to its event
   * is phase_id → phases.tournament_id → tournaments.event_id, so the filter
   * goes through `!inner` embeds; a direct .eq('event_id') 400s on the unknown
   * column and takes the whole query with it. Same constraint, same shape as
   * deletion-requests.service.ts.
   */
  private async countBoutProgress(eventId: string): Promise<LiveBoardProgress> {
    const db = this.supabase.service;
    const scoped = 'id, phases!inner(tournaments!inner(event_id))';
    const [done, total] = await Promise.all([
      db
        .from('matches')
        .select(scoped, { count: 'exact', head: true })
        .eq('phases.tournaments.event_id', eventId)
        .eq('status', 'completed'),
      db
        .from('matches')
        .select(scoped, { count: 'exact', head: true })
        .eq('phases.tournaments.event_id', eventId)
        .neq('status', 'voided'),
    ]);
    const uncounted = done.error ?? total.error;
    if (uncounted) throw databaseFailed('the count of matches', uncounted);
    return { completed: done.count ?? 0, total: total.count ?? 0 };
  }

  /**
   * Clear a scorer's needs-attention flag from the Live board. The only
   * in-board write; same event-scoped org-role gate as {@link getLiveBoard}.
   */
  async acknowledgeAttention(
    req: FastifyRequest,
    eventId: string,
    staffAccountId: string,
  ): Promise<{ ok: true }> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw new UnauthorizedException('Organizer session required');
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');

    const { error } = await this.supabase.service
      .from('event_staff_accounts')
      .update({ needs_attention: false, needs_attention_reason: null })
      .eq('event_id', eventId)
      .eq('id', staffAccountId);
    if (error) throw databaseFailed('the write of event_staff_accounts', error);
    return { ok: true };
  }

  /**
   * An organiser saw a winner decision: it leaves the Live board. The same door as
   * {@link acknowledgeAttention}. Safe to repeat, and a decision taken back meanwhile is left alone.
   */
  async acknowledgeDecision(
    req: FastifyRequest,
    eventId: string,
    recordId: string,
  ): Promise<{ ok: true }> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw new UnauthorizedException('Organizer session required');
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(event.organization_id, userId, 'scorekeeper');

    // The Event of the path is the one the caller may act on: the record must be of it.
    const { data, error: readError } = await this.supabase.service
      .from('match_forfeits')
      .select('id, tournaments!inner(event_id)')
      .eq('id', recordId)
      .eq('tournaments.event_id', eventId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of match_forfeits', readError);
    if (!data) throw new NotFoundException('No such decision in this event');

    const { error } = await this.supabase.service
      .from('match_forfeits')
      .update({ acknowledged_at: new Date().toISOString() })
      .eq('id', recordId)
      .is('acknowledged_at', null);
    if (error) throw databaseFailed('the write of match_forfeits', error);
    return { ok: true };
  }

  /**
   * `whenOver` is `'leave-to-handler'` for a hit, a card, a protest, a score correction, a line-up, a clock
   * press sent late and a "Start round N+1" sent late, the only WRITES that pass
   * it (rulings 233, 240, 240a; a protest and a line-up as a card), and for the reads of
   * `authorizeMatchScoringRead` (259). A pad queues those writes offline and
   * may send them after its Event is completed or archived; their handler
   * answers one the server already holds and refuses a new one with a code the
   * pad holds. Refused here, the pad
   * cannot tell the two apart and retries both for ever. WHO may score is asked
   * all the same: an account's role in the organisation; a PIN session's
   * token, account, role, Event and piste. `'leave-account-to-handler'` is for
   * the four corrections (ruling 249): an account alone reaches the handler.
   * On an over Event a super admin passes both with no role in the
   * organisation (ruling 251).
   */
  async authorizeMatchScoring(
    req: FastifyRequest,
    matchId: string,
    whenOver: WhenEventOver = 'refuse',
  ): Promise<ScoringActor> {
    const userId = await this.getSupabaseUserId(req);
    if (userId) {
      const match = await this.getMatchContext(matchId, whenOver);
      // Over here means the door leaves it to its handler: any other door was
      // refused by the read above. A bout of a finished Event may be locked,
      // and the correction is this caller's to make.
      if (isOver(match.eventStatus) && (await this.isSuperAdmin(userId))) {
        return { userId, canOverrideLocked: true, correctsOverEvent: true };
      }
      const role = await mayScore(
        this.orgs.assertOrgRole(match.organizationId, userId, 'scorekeeper'),
      );
      return { userId, canOverrideLocked: roleAtLeast(role, 'editor') };
    }
    const padWhenOver: WhenEventOver = whenOver === 'leave-to-handler' ? whenOver : 'refuse';

    // The single choke point for every staff-token write to a bout — exchanges,
    // penalties, the clock and the match itself all resolve their actor through
    // here. Gating the role at this one call covers all of them; a desk or gear
    // account is refused before the piste-assignment check it could never pass
    // anyway, with a reason that names the real cause.
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES, padWhenOver);
    const match = await this.getMatchContext(matchId, padWhenOver);
    if (match.eventId !== staff.event_id) throw new ForbiddenException('Wrong staff event');
    if (!match.liceId) throw new ForbiddenException('Match has no assigned Lice');
    const assigned = await this.isLiceAssigned(staff.id, match.liceId);
    if (!assigned) throw new ForbiddenException('Staff account is not assigned to this Lice');
    return { staffAccountId: staff.id, canOverrideLocked: false };
  }

  /**
   * Who may score this bout, asked for a READ of what the scorer needs: the
   * undo preview, the card rules, the card history (ruling 259). An over Event
   * is no bar to a read, so only that refusal is skipped: every check of the
   * person runs, and on an over Event a super admin passes with no role (ruling
   * 251). Never for a write: a write's door says what its handler does there.
   */
  async authorizeMatchScoringRead(req: FastifyRequest, matchId: string): Promise<ScoringActor> {
    return this.authorizeMatchScoring(req, matchId, 'leave-to-handler');
  }

  /**
   * Scoring for ACCESS, organizer PROBED for the discard capability.
   *
   * The un-completion paths — reset, the clock, the pre-flight — all have to be
   * reachable by whoever is running the piste, because that is who un-does a
   * bout. But only an organiser may un-do one that a LATER bout has already been
   * fought, and `authorizeMatchScoring` cannot say who that is: it grants
   * `canOverrideLocked` and nothing else.
   *
   * Authorising with the organiser check instead would lock the pad out of
   * resetting anything. Asking both is what lets the same route serve both, and
   * it asks the question the write path itself will ask, so the pre-flight can
   * never promise an override the reset then refuses.
   *
   * The probe's refusal is a `false`, never a 403 — being unable to discard is
   * not being unable to act. A fault of it is a fault (`isGranted`).
   */
  async authorizeMatchScoringWithDiscard(
    req: FastifyRequest,
    matchId: string,
    door: 'write' | 'read' = 'write',
  ): Promise<ScoringActor> {
    const actor =
      door === 'read'
        ? await this.authorizeMatchScoringRead(req, matchId)
        : await this.authorizeMatchScoring(req, matchId);
    const canDiscardDependentResults = await isGranted(this.authorizeMatchOrganizer(req, matchId));
    return { ...actor, canDiscardDependentResults };
  }

  async authorizeMatchOrganizer(req: FastifyRequest, matchId: string): Promise<ScoringActor> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw organizerSessionRequired(getStaffSession(req) !== null);
    const match = await this.getMatchContext(matchId);
    await this.orgs.assertOrgRole(match.organizationId, userId, 'editor');
    return { userId, canOverrideLocked: true, canDiscardDependentResults: true };
  }

  /**
   * Who may READ a bout's record, its audit trail and its live forfeit: an
   * editor of the organisation. An over Event is no bar to a read. There a
   * super admin reads it too, with no role in the organisation: the corrections
   * of an over Event are a super admin's (rulings 251, 255).
   */
  async authorizeMatchRecordRead(req: FastifyRequest, matchId: string): Promise<void> {
    const userId = await this.getSupabaseUserId(req);
    if (!userId) throw organizerSessionRequired(getStaffSession(req) !== null);
    const match = await this.getMatchContext(matchId, 'read');
    if (isOver(match.eventStatus) && (await this.isSuperAdmin(userId))) return;
    await this.orgs.assertOrgRole(match.organizationId, userId, 'editor');
  }

  /**
   * Reopen (unlock) a locked match. The required role depends on the
   * tournament's auto-lock setting: a tournament organiser (editor+) may
   * always reopen, but when auto-lock is DISABLED the event staff running
   * the piste (scorekeeper user or assigned staff account) may reopen too.
   */
  async authorizeMatchUnlock(req: FastifyRequest, matchId: string): Promise<ScoringActor> {
    const match = await this.getMatchContext(matchId);
    const lockConfig = normalizeTournamentLockConfig(match.lockConfigJson);
    if (!lockConfig.autoLockEnabled) {
      const actor = await this.authorizeMatchScoring(req, matchId);
      return { ...actor, canOverrideLocked: true };
    }
    return this.authorizeMatchOrganizer(req, matchId);
  }

  async authorizeExchangeScoring(req: FastifyRequest, exchangeId: string): Promise<ScoringActor> {
    const { data, error } = await this.supabase.service
      .from('exchanges')
      .select('match_id')
      .eq('id', exchangeId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of exchanges', error);
    if (!data) throw entryNotFound('Exchange');
    return this.authorizeMatchScoring(
      req,
      (data as { match_id: string }).match_id,
      'leave-account-to-handler',
    );
  }

  /** Who may void an entry of a Match's sheet: who may score its Match. */
  async authorizeEntryScoring(
    req: FastifyRequest,
    table: keyof typeof SHEET_ENTRY,
    entryId: string,
  ): Promise<ScoringActor> {
    const { data, error } = await this.supabase.service
      .from(table)
      .select('match_id')
      .eq('id', entryId)
      .maybeSingle();
    if (error) throw databaseFailed(`the read of ${table}`, error);
    if (!data) {
      throw entryNotFound(SHEET_ENTRY[table]);
    }
    return this.authorizeMatchScoring(
      req,
      (data as { match_id: string }).match_id,
      'leave-account-to-handler',
    );
  }

  async authorizeForfeitOrganizer(req: FastifyRequest, forfeitId: string): Promise<ScoringActor> {
    const { data, error } = await this.supabase.service
      .from('match_forfeits')
      .select('match_id')
      .eq('id', forfeitId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of match_forfeits', error);
    if (!data) throw new NotFoundException('Forfeit not found');
    return this.authorizeMatchOrganizer(req, (data as { match_id: string }).match_id);
  }

  /**
   * The piste a public URL names, within the event that URL names.
   *
   * The name is matched HERE, over the event's own pistes, rather than by the
   * database. `.ilike('name', liceName)` put the URL straight into a LIKE
   * pattern: `…/lices/Piste_1/current` answered with `Piste 1`'s scoreboard on
   * a venue screen, and `…/lices/%/current` matched every piste, so
   * `maybeSingle` raised PGRST116 and the page showed PostgREST's own message
   * as a 400. `.eq` is not the exchange for it — piste names carry spaces and
   * capitals, and only a typed name is trimmed on the way in
   * (`lices.service.ts`; the venue catalogue copies its own through untouched),
   * so a URL built from a stored name has to match one that differs in padding
   * or case.
   *
   * Nothing stops two pistes of one event sharing a name once folded, so this
   * is a resolution with a deciding order — the layout order the organiser set,
   * then the id — not a lookup that can assume one answer.
   */
  async getPublicLiceCurrent(eventSlug: string, liceName: string, reader: PublicReader) {
    const event = await this.findEventBySlug(eventSlug);
    // A draft or test Event answers as an unknown slug, and a bout the caller may not
    // see is left off the board (rulings 82, 83, 89, 101): a projector with no login is dark.
    const insider = await isInsider({ supabase: this.supabase, orgs: this.orgs }, event, reader);
    if (!isPublicEvent(event) && !insider) {
      throw new NotFoundException('Event not found');
    }
    const { data, error } = await this.supabase.service
      .from('lices')
      .select('id,name')
      .eq('event_id', event.id)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true });
    if (error) throw databaseFailed('the read of lices', error);
    const wanted = foldLiceName(liceName);
    const matched = ((data ?? []) as Array<{ id: string; name: string }>).filter(
      (row) => foldLiceName(row.name) === wanted,
    );
    const lice = matched[0];
    if (!lice) throw new NotFoundException('Lice not found');
    if (matched.length > 1) {
      // Every piste of an event carries `sort_order` 0 until an organiser
      // arranges them, so between two same-named pistes the tiebreak is
      // usually a random uuid. Whoever is watching the screen cannot tell,
      // so say it here — the old lookup at least failed loudly.
      this.logger.warn(
        `event ${event.id} has ${matched.length} pistes named "${wanted}"; showing ${lice.id}`,
      );
    }
    const board = await this.getCurrentForLiceId(lice.id, {
      publicOnly: !insider,
      presentedFirst: true,
    });
    // The public channel never carries what this Event hides: its screen polls (ruling 92).
    const deps = { supabase: this.supabase };
    const hiddenFromPublic = insider && (await eventHidesFromPublic(deps, event));
    return { ...board, hiddenFromPublic };
  }

  /** The route has already hidden a bout the reader may not see; `reader` narrows its NEXT bout. */
  async getPublicMatchDisplay(matchId: string, reader: PublicReader) {
    return this.getMatchDisplayPayload(matchId, reader);
  }

  /**
   * Previous + next match on the same lice, in schedule order. Public —
   * the scoring pad's prev/next header tiles read this instead of the
   * staff lice-queue endpoint (which 401s for an organizer session).
   * "previous" is an already-played match, so unlike resolveNextMatchOnLice
   * we order the full non-voided list by scheduled_at and pick the
   * immediate neighbours by index. The route has already hidden a bout the
   * reader may not see; an outsider's list skips an unpublished Tournament's
   * bouts, in SQL (rulings 82, 83).
   */
  async getMatchNeighbors(
    matchId: string,
    reader: PublicReader,
  ): Promise<{ previous: NeighborTile | null; next: NeighborTile | null }> {
    const { data: current, error: curErr } = await this.supabase.service
      .from('matches')
      .select('id,lice_id')
      .eq('id', matchId)
      .maybeSingle();
    if (curErr) throw databaseFailed('the read of matches', curErr);
    if (!current) throw new NotFoundException('Match not found');
    const liceId = (current as { lice_id: string | null }).lice_id;
    if (!liceId) return { previous: null, next: null };

    const deps = { supabase: this.supabase, orgs: this.orgs };
    const publicOnly = !(await seesHiddenOnLice(deps, liceId, reader));
    const onLice = this.supabase.service
      .from('matches')
      .select(
        // `!inner` all the way to the Tournament, for `onlyPublicTournaments`.
        'id,status,scheduled_at,match_number_label,red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name,clubs(name))),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name,clubs(name))),phases!inner(config_json,tournaments!inner(weapon,name,status)),pools(sort_order),bracket_slots(round),swiss_rounds(round_number),' +
          TEAM_SIDE_EMBEDS,
      )
      .eq('lice_id', liceId)
      .in('status', ['scheduled', 'running', 'paused', 'completed']);
    const { data, error } = await (publicOnly ? onlyPublicTournaments(onLice) : onLice).order(
      'scheduled_at',
      { ascending: true, nullsFirst: false },
    );
    if (error) throw databaseFailed('the read of matches', error);

    // The order of the piste list, so the tiles and the list walk one piste the
    // same way. SQL sorts the bout number as text: M10 before M2.
    const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).sort(
      compareLiceMatchOrder,
    );
    const idx = rows.findIndex((r) => (r['id'] as string) === matchId);
    if (idx === -1) return { previous: null, next: null };
    return {
      previous: idx > 0 ? this.mapNeighborRow(rows[idx - 1]!) : null,
      next: idx < rows.length - 1 ? this.mapNeighborRow(rows[idx + 1]!) : null,
    };
  }

  private mapNeighborRow(row: Record<string, unknown>): NeighborTile {
    const sides = boutSideLabels(row as BoutSideEmbeds<{ name?: string | null }>);
    return {
      id: row['id'] as string,
      matchNumberLabel: (row['match_number_label'] as string | null) ?? null,
      roundCode: roundCodeFromMatchRow(row),
      ...sideNamesAndColours(sides),
      redClub: sides.red.club?.name ?? null,
      blueClub: sides.blue.club?.name ?? null,
    };
  }

  /**
   * The staff session payload — returned by both `/staff-auth/me` and login.
   *
   * Carries `account.role` because the staff app has no other way to learn it:
   * the token has none, so the landing route after sign-in and every
   * role-specific nav item read it from here.
   *
   * `lices` stays on the payload for every role and is simply empty for a
   * desk, gear or photos account, which never has an assignment.
   *
   * The embedded event carries `logo_url` and `kind` because every staff screen
   * banners the event it is signed into — a volunteer handed a borrowed tablet
   * has to be able to tell a real event from yesterday's rehearsal, and `kind`
   * is what makes the TEST badge possible. Both ride this call rather than a
   * second fetch, so the banner costs no extra request.
   */
  private async getMeForStaff(staffAccountId: string) {
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .select(
        'id,event_id,display_name,username,status,role,events(id,slug,name,status,event_kind,logo_url)',
      )
      .eq('id', staffAccountId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of event_staff_accounts', error);
    if (!data) throw new UnauthorizedException('Staff account not found');
    return {
      type: 'staff',
      account: withEventKind(data),
      lices: await this.getAssignedLices(staffAccountId),
    };
  }

  private async getAssignedLices(staffAccountId: string) {
    const { data, error } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .select('lices(id,name,location_label,color_hex,sort_order)')
      .eq('staff_account_id', staffAccountId);
    if (error) throw databaseFailed('the read of event_staff_lice_assignments', error);
    const rows = (data ?? []) as unknown as Array<{
      lices: {
        id: string;
        name: string;
        location_label?: string | null;
        color_hex?: string | null;
        sort_order?: number;
      };
    }>;
    return Promise.all(
      rows.map(async (row: { lices: { id: string; name: string } }) => {
        const current = await this.getCurrentForLiceId(row.lices.id, { publicOnly: false });
        return { ...row.lices, currentMatch: current.current, event: current.event };
      }),
    );
  }

  /**
   * `current` is the bout of TODAY, on the Event's clock (`piste-next.ts`): one left
   * unfought yesterday does not come before it.
   *
   * Falls back to the next SCHEDULED bout when nothing is running — the
   * /lices picker and the public lice display both need something to
   * point at, and the TV would flip to its waiting screen without it.
   *
   * So `current != null` does NOT mean "a bout is in progress". Read
   * `current.status` before showing any liveness cue; inferring liveness
   * from presence is what made three surfaces render a scheduled match
   * under a "LIVE" banner.
   */
  private async getCurrentForLiceId(liceId: string, { publicOnly, presentedFirst }: BoardReader) {
    const { data: lice, error: liceError } = await this.supabase.service
      .from('lices')
      .select('id,name,event_id,events(id,slug,name,status,timezone)')
      .eq('id', liceId)
      .maybeSingle();
    if (liceError) throw databaseFailed('the read of lices', liceError);
    if (!lice) throw new NotFoundException('Lice not found');

    const { zone } = eventZone((lice.events as { timezone?: unknown } | null)?.timezone);
    const nowIso = new Date().toISOString();
    const today = { day: pisteDayAt(nowIso, zone), zone, nowIso };
    const onLice = this.supabase.service
      .from('matches')
      .select(LICE_MATCH_SELECT)
      .eq('lice_id', liceId)
      .in('status', ['running', 'paused', 'scheduled']);
    const [{ data: matches, error }, started] = await Promise.all([
      publicOnly ? onlyPublicTournaments(onLice) : onLice,
      readStartedAndOver(this.supabase.service, [liceId], today),
    ]);
    if (error) throw databaseFailed('the read of matches', error);

    // `LICE_MATCH_SELECT` is a concatenated const, so supabase-js cannot infer
    // a row type from it the way it does from an inline literal.
    const rows = (matches ?? []) as unknown as Array<Record<string, unknown>>;
    const board = pisteBoard(rows, started, today);
    const presented =
      presentedFirst && !isLiveStatus(board.current?.['status'] as string)
        ? await presentedBoutOnLice(this.supabase.service, liceId, publicOnly)
        : null;
    const { current, queue } = presented ? boardPresenting(presented, rows, started, today) : board;
    return {
      liceId: (lice as { id: string }).id,
      liceName: (lice as { name: string }).name,
      event: (lice as { events: unknown }).events,
      current: current && this.mapCurrentMatch(current),
      queue: queue.map((match) => this.mapCurrentMatch(match)),
    };
  }

  /**
   * Every match on a lice, in schedule order, COMPLETED ONES INCLUDED.
   *
   * Separate from `getCurrentForLiceId` on purpose. That method's
   * `{current, queue}` shape is read once per assigned lice by the /lices
   * picker (an N+1 we do not want to make heavier) and by the PUBLIC lice
   * display, so it stays capped and status-filtered. This is the piste
   * operator's whole day: unbounded, played bouts included, and carrying the
   * referee line.
   */
  async getAssignedLiceMatches(req: FastifyRequest, liceId: string) {
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES);
    const assigned = await this.isLiceAssigned(staff.id, liceId);
    if (!assigned) throw new ForbiddenException('Staff account is not assigned to this Lice');
    return this.getMatchesForLiceId(liceId);
  }

  /**
   * Every bout of an assigned piste, each as the pad reads one bout, for the
   * tablet to keep (`lice-bouts.ts`). The bar of the piste list.
   */
  async getAssignedLiceBouts(req: FastifyRequest, liceId: string) {
    await this.requireLiceAccess(req, liceId);
    return liceBouts(this.supabase.service, liceId, this.rulesets, this.logger);
  }

  /**
   * Pools + matches for a tournament, for the piste screen.
   *
   * Exists rather than pointing the tablet at `/tournaments/:id/pools-with-matches`
   * because that route is for members of the tournament's club (ruling 79), and
   * a staff session is not one. This one pins the tournament to the staff
   * session's own event first.
   */
  async getAssignedLiceTournamentPools(req: FastifyRequest, liceId: string, tournamentId: string) {
    await this.requireTournamentInStaffEvent(req, liceId, tournamentId);
    return this.phases.listPoolsWithMatches(tournamentId);
  }

  /** Bracket for a tournament on this lice. Same event-pinning as the pools route. */
  async getAssignedLiceTournamentBracket(
    req: FastifyRequest,
    liceId: string,
    tournamentId: string,
  ) {
    await this.requireTournamentInStaffEvent(req, liceId, tournamentId);
    return this.phases.getTournamentBracket(tournamentId);
  }

  /** Staff session that is actually assigned to this lice, or 403. */
  private async requireLiceAccess(req: FastifyRequest, liceId: string): Promise<StaffAccountRow> {
    const staff = await this.requireStaffFromRequest(req, SCORING_ROLES);
    const assigned = await this.isLiceAssigned(staff.id, liceId);
    if (!assigned) throw new ForbiddenException('Staff account is not assigned to this Lice');
    return staff;
  }

  /**
   * …and the tournament belongs to that staff account's event.
   *
   * Without this, a PIN issued for one event would read another event's draw.
   */
  private async requireTournamentInStaffEvent(
    req: FastifyRequest,
    liceId: string,
    tournamentId: string,
  ): Promise<void> {
    const staff = await this.requireLiceAccess(req, liceId);
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id,event_id')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException('Tournament not found');
    if ((data as { event_id: string }).event_id !== staff.event_id) {
      throw new ForbiddenException('Tournament belongs to another event');
    }
  }

  private async getMatchesForLiceId(liceId: string): Promise<LiceMatchesPayload> {
    const { data: lice, error: liceError } = await this.supabase.service
      .from('lices')
      .select('id,name,event_id,events(id,slug,name,status)')
      .eq('id', liceId)
      .maybeSingle();
    if (liceError) throw databaseFailed('the read of lices', liceError);
    if (!lice) throw new NotFoundException('Lice not found');
    const row = lice as { id: string; name: string; event_id: string; events: unknown };

    const { data, error } = await this.supabase.service
      .from('matches')
      .select(LICE_MATCH_SELECT)
      .eq('lice_id', liceId)
      .in('status', [...LICE_MATCH_STATUSES])
      // No .limit(): the operator asked for the whole lice, and the three
      // truncations on the old endpoint are exactly why a played bout was
      // unreachable from this screen.
      .order('scheduled_at', { ascending: true, nullsFirst: false });
    if (error) throw databaseFailed('the read of matches', error);

    // One query for the event's assignments; precedence is then resolved in
    // memory per match, so this stays a fixed 3 round trips however many bouts
    // the lice holds.
    const assignments = await fetchRefereeAssignmentIndex(this.supabase.service, row.event_id);
    const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).sort(
      compareLiceMatchOrder,
    );

    return {
      liceId: row.id,
      liceName: row.name,
      event: row.events as LiceMatchesPayload['event'],
      matches: rows.map((match) =>
        mapLiceMatchRow(
          match,
          resolveMatchReferees(assignments, {
            matchId: match['id'] as string,
            poolId: (match['pool_id'] as string | null) ?? null,
            liceId,
          }),
        ),
      ),
    };
  }

  private async getMatchDisplayPayload(matchId: string, reader: PublicReader) {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        // Extended for the external-display redesign:
        //   - pools(id,name) so the title can show "Pool A" without
        //     a separate fetch.
        //   - persons embeds carry club_id + clubs(name, logo_url).
        //     0081 simplified the schema so the global_persons club
        //     fallback is no longer needed — persons.club_id is
        //     populated eagerly at insert/link time.
        //   - match_rules: the bout's own copy of its rules, the only source of its match format
        //     (the Tournament's may be partial, and moves on after the bout starts).
        //   - the team sides: a team's name, colour and logo (call 6).
        //   - presentation_from, the Event's status, the slot's position: can the bout be presented (1823).
        '*,lices(id,name,events(id,slug,name,status,timezone)),red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name,club_id,clubs(name,logo_url),global_persons(photo_url))),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name,club_id,clubs(name,logo_url),global_persons(photo_url))),phases(type,config_json,tournaments(id,name,weapon,scoring_config_json,seat_weapons,armoury,presentation_from,events(status))),pools(id,name,sort_order),bracket_slots(round,position),swiss_rounds(round_number),match_rules(ruleset_code,ruleset_version,ruleset_config),' +
          TEAM_SIDE_EMBEDS,
      )
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw new NotFoundException('Match not found');

    // Sibling matches in the same pool drive Fight X / Y. Skipped
    // for bracket matches (pool_id is null).
    let fightIndex: number | null = null;
    let totalFightsInPool: number | null = null;
    const poolId = (data as { pool_id?: string | null }).pool_id ?? null;
    if (poolId) {
      const { data: siblings, error: siblingsErr } = await this.supabase.service
        .from('matches')
        .select('id, match_number_label')
        .eq('pool_id', poolId)
        .order('match_number_label', { ascending: true });
      if (siblingsErr) throw databaseFailed('the read of matches', siblingsErr);
      const ordered = (siblings ?? []) as Array<{ id: string; match_number_label: string | null }>;
      totalFightsInPool = ordered.length;
      const idx = ordered.findIndex((m) => m.id === matchId);
      fightIndex = idx >= 0 ? idx + 1 : null;
    }

    // Next match on the same lice — used by the TV display's auto-
    // rollover (5s after a bout is over, the single-bout screens go to
    // this id) and the corner NEXT tile. Public, so narrowed to what `reader`
    // may see: the tile names fighters, and the rollover opens the bout.
    // The select is built with a constant: supabase-js cannot type its row.
    const row = data as unknown as Record<string, unknown>;
    const nextMatch = await this.resolveNextMatchOnLice(row, reader);

    // The format is shown as the bout is scored: its ruleset's strips applied.
    const ruleset = this.rulesets && (await shownRulesetOf(matchId, row, this.rulesets));
    const base = this.mapDisplayMatch(row, { fightIndex, totalFightsInPool, ruleset });
    return {
      ...base,
      ...(await onPisteOfBout(this.supabase.service, row)),
      nextMatchId: nextMatch?.id ?? null,
      nextMatch,
    };
  }

  /**
   * The next bout of the shown bout's own day (`nextAfter`). An outsider is not
   * handed a bout of an unpublished Tournament (rulings 82, 89). The shown bout
   * is visible to the reader, so the piste's Event is not a draft to them.
   */
  private async resolveNextMatchOnLice(
    shown: Record<string, unknown>,
    reader: PublicReader,
  ): Promise<{
    id: string;
    matchNumberLabel: string | null;
    roundCode: string | null;
    redFighterName: string | null;
    blueFighterName: string | null;
    redColour: string | null;
    blueColour: string | null;
  } | null> {
    const liceId = shown['lice_id'];
    if (typeof liceId !== 'string') return null;
    const lice = shown['lices'] as { events?: { timezone?: unknown } | null } | null;
    const { zone } = eventZone(lice?.events?.timezone);
    const today = dayOfBout(shown, zone, new Date().toISOString());
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const publicOnly = !(await seesHiddenOnLice(deps, liceId, reader));
    const onLice = this.supabase.service
      .from('matches')
      .select(
        // `!inner` all the way to the Tournament, for `onlyPublicTournaments`.
        'id,status,scheduled_at,started_at,updated_at,match_number_label,red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),phases!inner(config_json,tournaments!inner(weapon,name,status)),pools(sort_order),bracket_slots(round),swiss_rounds(round_number),' +
          TEAM_SIDE_EMBEDS,
      )
      .eq('lice_id', liceId)
      .in('status', ['running', 'paused', 'scheduled']);
    const [{ data, error }, started] = await Promise.all([
      publicOnly ? onlyPublicTournaments(onLice) : onLice,
      readStartedAndOver(this.supabase.service, [liceId], today),
    ]);
    if (error) throw databaseFailed('the read of matches', error);
    const open = (data ?? []) as unknown as Array<Record<string, unknown>>;
    const row = nextAfter(shown, open, started, today);
    if (!row) return null;
    return {
      id: row['id'] as string,
      matchNumberLabel: (row['match_number_label'] as string | null) ?? null,
      roundCode: roundCodeFromMatchRow(row),
      ...sideNamesAndColours(boutSideLabels(row as BoutSideEmbeds<never>)),
    };
  }

  private async getMatchContext(matchId: string, whenOver: WhenEventOver | 'read' = 'refuse') {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'id,lice_id,phases!inner(tournaments!inner(id,event_id,lock_config_json,events!inner(organization_id,status)))',
      )
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchNotFound();
    const row = data as unknown as {
      lice_id: string | null;
      phases:
        | { tournaments: MatchTournamentRow }
        | Array<{ tournaments: MatchTournamentRow | MatchTournamentRow[] }>;
    };
    const phase = Array.isArray(row.phases) ? row.phases[0] : row.phases;
    const tournament = Array.isArray(phase?.tournaments)
      ? phase.tournaments[0]
      : phase?.tournaments;
    if (!tournament) throw new NotFoundException('Match tournament not found');
    if (whenOver === 'refuse' && ['completed', 'archived'].includes(tournament.events.status)) {
      throw eventNotOpenForStaff();
    }
    return {
      liceId: row.lice_id,
      eventId: tournament.event_id,
      organizationId: tournament.events.organization_id,
      eventStatus: tournament.events.status,
      tournamentId: tournament.id,
      lockConfigJson: tournament.lock_config_json,
    };
  }

  /**
   * The staff session behind this request, or 401/403.
   *
   * `allowedRoles` gates EVENT-scoped on `event_staff_accounts.role`, read from
   * the row on every call. The mc_staff token carries no role on purpose (see
   * 0173): an organiser who re-roles a volunteer mid-event must take effect on
   * that volunteer's next tap, and a staff session lasts the whole event day.
   *
   * Omit it for the surfaces every role shares — `/staff-auth/me` and the
   * heartbeat, which a desk tablet sends exactly like a scoring tablet.
   *
   * `whenOver` skips the over-Event refusal alone, for a queued hit, card or
   * clock press and for a read (see `authorizeMatchScoring`). Every check of the person runs
   * before it.
   */
  private async requireStaffFromRequest(
    req: FastifyRequest,
    allowedRoles?: readonly StaffRole[],
    whenOver: WhenEventOver = 'refuse',
  ): Promise<StaffAccountRow> {
    const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
    const token = cookies?.[STAFF_COOKIE_NAME];
    if (!token) throw new UnauthorizedException('Staff session required');
    const payload = this.jwt.verify(token);
    const account = await this.getAccountForEvent(payload.event_id, payload.sub);
    const verdict = staffSessionVerdict(payload.pca, account);
    if (verdict === 'disabled') throw staffAccountDisabled();
    // A token of another PIN than the stored one (ruling 1051), or with no PIN claim (issued
    // before it existed; the column is never null): a 401, so the pad goes to its sign-in screen
    // and keeps its queue (ruling 342). Exact equality, never a time comparison: a sign-in checked
    // against the old PIN in the same second as the reset carries the old value.
    if (verdict === 'pin_changed') {
      throw new UnauthorizedException('Staff session ended: the PIN was changed');
    }
    if (allowedRoles && !allowedRoles.includes(parseStaffRole(account.role))) {
      throw staffRoleNotAllowed();
    }
    if (whenOver === 'refuse') {
      this.assertEventOpenFor(
        await this.getEventById(account.event_id),
        parseStaffRole(account.role),
      );
    }
    return account;
  }

  private async getSupabaseUserId(req: FastifyRequest): Promise<string | undefined> {
    const authHeader = req.headers['authorization'];
    const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7)
      : cookies?.['sb-access-token'];
    if (!token) return undefined;
    // Not the auth server alone: when it does not answer, the token is checked
    // here, or a signed-in organiser reads as nobody and the pad sends her to
    // its sign-in screen (ruling 342).
    return (await this.supabase.getAuthUser(token))?.id;
  }

  private async assertCanManageEventStaff(eventId: string, userId: string) {
    const event = await this.getEventById(eventId);
    await this.orgs.assertOrgRole(event.organization_id, userId, 'editor');
  }

  /** `super_admin` exactly, as the over-Event guard of the handlers asks. A failed read throws. */
  private isSuperAdmin(userId: string): Promise<boolean> {
    return readPlatformTier(this.supabase, userId, 'super_admin');
  }

  private async getEventById(eventId: string): Promise<EventRow> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id,organization_id,slug,name,status,start_date,end_date,timezone')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException('Event not found');
    return data as EventRow;
  }

  private async findEventBySlug(slug: string): Promise<EventRow> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id,organization_id,slug,name,status,event_kind,start_date,end_date,timezone')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException('Event not found');
    return data as EventRow;
  }

  /**
   * Whether a staff login may still act on this Event. Archived: no job. Completed: only the
   * `photos` job, because phones send photos until the end of the day after the last day and
   * someone approves them (ruling 437). A null job (no such account) is refused like every job but `photos`.
   */
  private assertEventOpenFor(event: EventRow, job: StaffRole | null) {
    if (event.status === 'archived') throw eventNotOpenForStaff();
    if (event.status === 'completed' && job !== 'photos') throw eventNotOpenForStaff();
  }

  /** Until the Event closes, 06:00 after its last day on its own clock (rulings 154, 155). */
  private getStaffSessionExpiry(event: EventRow) {
    const window = eventOpenWindow(event);
    if (!window) {
      this.logger.warn(`Event ${event.id}: its dates cannot be read; sign-in lasts 12 hours`);
    } else if (window.unknownZone) {
      this.logger.warn(unknownZoneWarning(event.id, event.timezone));
    }
    const end = window?.closesAt;
    const fallback = new Date(Date.now() + 12 * 60 * 60 * 1000);
    return !end || end.getTime() < Date.now() ? fallback : end;
  }

  private async getAccountForEvent(
    eventId: string,
    accountId: string,
  ): Promise<StaffAccountRow & { pin_changed_at: string }> {
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .select('id,event_id,display_name,username,pin_hash,status,role,pin_changed_at')
      .eq('event_id', eventId)
      .eq('id', accountId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of event_staff_accounts', error);
    if (!data) throw new NotFoundException('Staff account not found');
    return data as StaffAccountRow & { pin_changed_at: string };
  }

  private async listAssignmentsForEvent(eventId: string) {
    const { data, error } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .select('staff_account_id,lice_id')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of event_staff_lice_assignments', error);
    return data ?? [];
  }

  private async isLiceAssigned(staffAccountId: string, liceId: string) {
    const { data, error } = await this.supabase.service
      .from('event_staff_lice_assignments')
      .select('id')
      .eq('staff_account_id', staffAccountId)
      .eq('lice_id', liceId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of event_staff_lice_assignments', error);
    return Boolean(data);
  }

  /**
   * The one place a PIN becomes stored state — createAccount and resetPin both
   * come through here, and login goes through `verifyPin` instead. So the
   * strength check lives here rather than at the two call sites: a third write
   * path added later is covered without anyone remembering to, and the login
   * path cannot accidentally inherit a rule that would turn a wrong credential
   * into a 400 (see the note on `pin` in staffLoginSchema).
   */
  private async hashPin(pin: string) {
    const weakness = isWeakPin(pin);
    if (weakness) {
      throw new BadRequestException({ code: 'weak_pin', reason: weakness });
    }
    const salt = randomBytes(16);
    const key = (await scrypt(pin, salt, 32)) as Buffer;
    return `scrypt:${salt.toString('base64')}:${key.toString('base64')}`;
  }

  private async verifyPin(pin: string, hash: string) {
    const [algorithm, salt, stored] = hash.split(':');
    if (algorithm !== 'scrypt' || !salt || !stored) return false;
    const key = (await scrypt(pin, Buffer.from(salt, 'base64'), 32)) as Buffer;
    const storedKey = Buffer.from(stored, 'base64');
    return key.length === storedKey.length && timingSafeEqual(key, storedKey);
  }

  private mapCurrentMatch(match: Record<string, unknown>) {
    const phase = match['phases'] as {
      type?: string;
      config_json?: Record<string, unknown> | null;
      tournaments?: {
        id?: string;
        name?: string;
        weapon?: string;
        scoring_config_json?: unknown;
      };
    } | null;
    const tournament = phase?.tournaments ?? null;
    const roundCode = roundCodeFromMatchRow(match);

    return {
      id: match['id'],
      status: match['status'],
      phaseType: phase?.type ?? null,
      scheduledAt: match['scheduled_at'],
      matchNumberLabel: match['match_number_label'],
      roundCode,
      redRegistrationId: match['red_registration_id'],
      blueRegistrationId: match['blue_registration_id'],
      redScore: match['red_score'],
      blueScore: match['blue_score'],
      sideOrder: match['side_order'] ?? 'red_left',
      lockedAt: match['locked_at'] ?? null,
      ...sideNamesAndColours(boutSideLabels(match as BoutSideEmbeds<never>)),
      tournamentId: tournament?.id ?? null,
      tournamentName: tournament?.name ?? null,
      weapon: tournament?.weapon ?? null,
      scoringConfig: tournament?.scoring_config_json ?? null,
    };
  }

  private mapDisplayMatch(
    match: Record<string, unknown>,
    extras: {
      fightIndex: number | null;
      totalFightsInPool: number | null;
      /** The ruleset the bout's copy names (`shownRulesetOf`): none when it is not read. */
      ruleset: Ruleset | undefined;
    },
  ) {
    type ClubsEmbed = { name?: string | null; logo_url?: string | null } | null;
    type PersonEmbed = {
      given_name?: string | null;
      family_name?: string | null;
      club_id?: string | null;
      clubs?: ClubsEmbed;
      // The fighter photo lives on the global identity, not the local
      // persons row — reached via persons.global_person_id. Null when the
      // local person isn't linked to a global_persons record yet.
      global_persons?: { photo_url?: string | null } | null;
    };
    const red = match['red'] as { persons?: PersonEmbed } | null;
    const blue = match['blue'] as { persons?: PersonEmbed } | null;
    const lices = match['lices'] as { id?: string; name?: string; events?: unknown } | null;
    const phases = match['phases'] as {
      type?: PhaseType;
      config_json?: Record<string, unknown> | null;
      tournaments?: {
        id?: string;
        name?: string;
        weapon?: string;
        scoring_config_json?: unknown;
        seat_weapons?: unknown;
        /** Read for the bout's own weapons (`teamsOf`); never sent on `tournament`. */
        armoury?: unknown;
        /** Read for the bout's presentation, both; never sent on `tournament`. */
        presentation_from?: unknown;
        events?: unknown;
      };
    } | null;
    const pool = match['pools'] as {
      id?: string;
      name?: string | null;
      sort_order?: number;
    } | null;
    const bracketSlot = match['bracket_slots'] as { round?: number } | null;
    const poolName = pool?.name ?? null;

    // Read club from persons.club_id. createPerson() now eagerly
    // copies global_persons.club_id into the local row at insert
    // time (and applyGlobalPersonDecision does the same on link),
    // so the global_persons fallback is no longer needed here —
    // matches 0081's view simplification.
    function resolveClub(
      side: { persons?: PersonEmbed } | null,
    ): { name: string; logoUrl: string | null } | null {
      const person = side?.persons;
      const local = person?.clubs;
      if (local && (local.name || local.logo_url)) {
        return { name: local.name ?? '', logoUrl: local.logo_url ?? null };
      }
      return null;
    }
    const redClub = resolveClub(red);
    const blueClub = resolveClub(blue);

    const weapon = phases?.tournaments?.weapon ?? null;
    const phaseCfg = phases?.config_json ?? null;
    const sizeRaw = (phaseCfg?.['bracketSize'] ?? phaseCfg?.['mainBracketSize']) as
      number | undefined;
    const bracketSize: number | null = typeof sizeRaw === 'number' ? sizeRaw : null;
    const { wbRounds, lbRounds } = bracketCodeConfig(phaseCfg);
    const poolNumber = typeof pool?.sort_order === 'number' ? pool.sort_order + 1 : null;
    const bracketRound = typeof bracketSlot?.round === 'number' ? bracketSlot.round : null;
    const swissRoundEmbed = match['swiss_rounds'] as { round_number?: number } | null;
    const swissRound =
      typeof swissRoundEmbed?.round_number === 'number' ? swissRoundEmbed.round_number : null;
    const matchNumberLabel = (match['match_number_label'] as string | null | undefined) ?? null;

    // Round token for the TV display's "tournament · phase · lice" line and the
    // scoring pad header, expanded to a human name client-side by
    // roundTokenLabel(). Null for pool matches, which show poolName instead.
    //
    // Swiss is included because it otherwise named NO phase at all: a Swiss
    // bout has neither a pool nor a bracket slot, so the line collapsed to
    // "Tournament · Lice 4". And the bracket side goes through bracketToken,
    // which is the same function that builds the code below — previously this
    // called bracketRoundLabel() directly WITHOUT wbRounds/lbRounds (already in
    // scope, and passed on the very next line), so a double-elim winners final,
    // grand final and grand final reset all displayed as "F".
    const roundToken =
      swissRound !== null
        ? `S${swissRound}`
        : bracketToken({ bracketRound, bracketSize, wbRounds, lbRounds });

    const roundCode = buildRoundCode({
      weapon,
      tournamentName: phases?.tournaments?.name ?? null,
      poolNumber,
      bracketRound,
      swissRound,
      bracketSize,
      wbRounds,
      lbRounds,
      matchNumberLabel,
      roundNumber: null,
    });

    // Effective best-of for this match's phase (1 = single round → TV hides the
    // round counter); medal matches resolve to finals via matchNumberLabel
    // inside getEffectiveBestOf.
    //
    // phaseType is read from phases.type, not inferred as `pool ? 'pool' :
    // undefined` — that guess is right for pools and bracket but silently bills
    // a Swiss bout (which has no pool) as BRACKET. It travels in the payload
    // too, so the scoreboards can count against the right time limit.
    const phaseType = phases?.type ?? null;
    // The bout's own copy, as the public bout page reads it; none that reads draws the
    // scoreboard's default (`boutMatchFormat` logs why). As the pad's: through its ruleset's
    // strips (`scoredMatchFormat`), so a Points cap bout shows points and no doubles ceiling.
    const boutFormat = boutMatchFormat(String(match['id'] ?? ''), match, extras.ruleset);
    const displayMatchFormat = boutFormat ?? DEFAULT_MATCH_FORMAT_CONFIG;
    const effectiveBestOf = getEffectiveBestOf(
      { phaseType: phaseType ?? undefined, matchNumberLabel },
      displayMatchFormat,
    );

    return {
      id: match['id'],
      status: match['status'],
      phaseType,
      scheduledAt: match['scheduled_at'],
      startedAt: match['started_at'],
      endedAt: match['ended_at'],
      matchNumberLabel: match['match_number_label'],
      roundCode,
      redScore: match['red_score'],
      blueScore: match['blue_score'],
      // Why the match ended ('first_to_points' | 'time_limit' | 'max_doubles' | 'venue_limit' |
      // 'team_out') + the winner (`winnerSideId`) — lets the TV show a 0-0
      // 'max_doubles' DOUBLE LOSS distinctly from a tie. Null on manual end /
      // legacy rows.
      endReason: match['end_reason'] ?? null,
      sideOrder: match['side_order'] ?? 'red_left',
      lockedAt: match['locked_at'] ?? null,
      ...displaySides(match),
      redFighterPhotoUrl: red?.persons?.global_persons?.photo_url ?? null,
      blueFighterPhotoUrl: blue?.persons?.global_persons?.photo_url ?? null,
      lice: lices,
      event: lices?.events ?? null,
      ...displayPresentationOf(match),
      // The embed as before the Armoury: what is read for the bout's own answer is not sent.
      tournament: phases?.tournaments ? tournamentOfDisplay(phases.tournaments) : null,
      scoringConfig: phases?.tournaments?.scoring_config_json ?? null,
      ...seatWeaponsField(phases?.tournaments?.seat_weapons),
      matchFormat: boutFormat,
      // Best-of-N round state for the TV/projector scoreboard.
      bestOf: effectiveBestOf,
      currentRound: (match['current_round'] as number | null) ?? 1,
      redRoundWins: (match['red_round_wins'] as number | null) ?? 0,
      blueRoundWins: (match['blue_round_wins'] as number | null) ?? 0,
      awaitingRoundAdvance: (match['awaiting_round_advance'] as boolean | null) ?? false,
      // The closed rounds as the summary carries them: the TV lists a series of duels (call 23).
      roundsJson: Array.isArray(match['rounds_json']) ? (match['rounds_json'] as unknown[]) : null,
      poolName,
      roundToken,
      fightIndex: extras.fightIndex,
      totalFightsInPool: extras.totalFightsInPool,
      redClub,
      blueClub,
    };
  }
}

/**
 * The sides of the display payload: each side's key, the winner's, and each name, colour chip and
 * logo (call 6: a team's logo where a Fighter's photo is). Keys come from the bout's columns, which
 * its `*` select reads.
 */
function displaySides(match: Record<string, unknown>) {
  const column = (name: string) => (match[name] as string | null | undefined) ?? null;
  const sides = boutSideLabels(match as BoutSideEmbeds<never>);
  return {
    redSideId: sideKey(column('red_registration_id'), column('red_team_id')),
    blueSideId: sideKey(column('blue_registration_id'), column('blue_team_id')),
    winnerSideId: sideKey(column('winner_registration_id'), column('winner_team_id')),
    ...sideNamesAndColours(sides),
    redLogoUrl: sides.red.logoUrl,
    blueLogoUrl: sides.blue.logoUrl,
  };
}

/**
 * Publish `events.event_kind` as `kind`, the name every client already uses.
 *
 * The column is `event_kind` (migration 0162) and this payload is otherwise the
 * raw row, so without this hop the staff app would read `account.events.kind`
 * as undefined and its TEST badge could never render. `listPickerEvents` maps
 * the same column the same way for the login screen — this keeps the two
 * surfaces reading one name for one thing.
 */
function withEventKind(account: unknown): unknown {
  const row = account as { events?: Record<string, unknown> | null };
  if (!row.events) return account;
  const { event_kind: eventKind, ...event } = row.events;
  return { ...row, events: { ...event, kind: eventKind ?? 'standard' } };
}

/**
 * A Tournament embed with its Armoury and its presentation setting left out: the TV payload's
 * `tournament` keeps its keys.
 */
function tournamentOfDisplay<
  T extends { armoury?: unknown; presentation_from?: unknown; events?: unknown },
>(tournament: T): Omit<T, 'armoury' | 'presentation_from' | 'events'> {
  const { armoury: _stock, presentation_from: _setting, events: _event, ...rest } = tournament;
  return rest;
}
