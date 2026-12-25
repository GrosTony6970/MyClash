import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AIUsageService } from '../ai-usage/ai-usage.service';
import { BoutWritesService } from '../bout-writes/bout-writes.service';
import { EventsService } from '../events/events.service';
import { LicesService } from '../lices/lices.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PersonsService } from '../persons/persons.service';
import { AssignmentsService } from '../registrations/assignments.service';
import { RegistrationsService } from '../registrations/registrations.service';
import { PhasesService } from '../phases/phases.service';
import { MatchPlacementService } from '../matches/match-placement.service';
import { isBoutStarted } from '../matches/bout-started';
import { AssignmentBoardService } from '../referees/assignment-board.service';
import { QualificationsService } from '../referees/qualifications.service';
import { RefereeLockService } from '../referees/referee-lock.service';
import { SupabaseService } from '../supabase/supabase.service';
import { TeamCompositionService } from '../teams/team-composition.service';
import { TeamDrawService } from '../teams/team-draw.service';
import { TeamRostersService } from '../teams/team-rosters.service';
import { TeamStatusService } from '../teams/team-status.service';
import { TeamsService } from '../teams/teams.service';
import { VenuesService } from '../venues/venues.service';
import { insertAuditLog } from '../../common/audit-log';
import { parseModelJson } from '../../common/model-json';
import { isUuidShape } from '../../common/uuid-shape';
import {
  isClaudeDraftType,
  type AssistantDraftType,
  type CreateOrganizerAIDraftDto,
  type OrganizerAIDraftType,
  type UpdateOrganizerAIDraftDto,
} from './dto/organizer-ai-assistant.dto';
import { draftClosed, OPEN_STATUSES, type DraftStatus } from './draft-closed';
import {
  assertActionsEditable,
  splitDraftEmails,
  withDraftEmails,
  type PeopleEmails,
} from './draft-emails';
import { draftReportOf } from './draft-report';
import {
  applyEventAction,
  assertEventDraftFits,
  eventActionFaults,
  isEventActionKind,
  ONE_EVENT_ACTION,
} from './event-actions';
import {
  applyRowAction,
  assertRowDraftFits,
  isRowActionKind,
  rowActionFaults,
  type RowOwners,
} from './row-actions';
import { assertMatchesBelongToEvent, assertTournamentsBelongToEvent } from '../events/in-event';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
import { draftsOfTeamFighters } from './unchecked-fighters';
import { draftsBreakingTeamRules } from './broken-teams';
import { teamSpreadFields } from './team-spread-fields';
import { bracketDraftFault, bracketDraftRequest } from './bracket-draft-request';
import { poolsDraftFault, poolsDraftNumbers } from './pools-draft-request';
import { readableDraftActions } from './readable-draft';
import { databaseFailed } from '../../common/database-failed';
import { storedReason } from '../../common/log-reason';
import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { FORMAT_CARD_IDS } from '@myclash/types/tournament-format';
import {
  createTournamentDto,
  createTournamentFaults,
  type DraftSource,
} from './tournament-create-action';

/**
 * Why a draft is closed, as `draftClosed` takes it, or null while it is open. A draft whose Apply
 * started is closed too, even when an action then failed: the claim set `applied_at`, the failure
 * keeps it, and the row reads `failed` ("Partially applied 1/2…"). Part of it may have run, the first action's own
 * writes too (a schedule batch writes row by row), so an edit back to `ready` and a
 * second Apply could run that again (the Tournament created twice). It cannot be rejected
 * either (ruling 997): it stays `failed`, and the page says Apply stopped before it finished. A
 * draft that failed the shape check never ran: it has no `applied_at` and stays open.
 *
 * A people draft MyClash closed itself says so, and never why (`draft-addresses.ts`), with its own
 * code: a page still showing it open says the same.
 */
function closedReason(
  draft: Pick<DraftRow, 'status' | 'applied_at' | 'error'>,
): Parameters<typeof draftClosed> | null {
  if (draft.status === 'rejected' && draft.error === PEOPLE_DRAFT_CLOSED_CODE) {
    return ['MyClash closed this draft. Ask for a new one.', PEOPLE_DRAFT_CLOSED_CODE];
  }
  if (!OPEN_STATUSES.includes(draft.status)) return [`This draft is already ${draft.status}.`];
  if (applyStarted(draft)) {
    return [
      'An Apply of this draft stopped before it finished. It cannot be changed, applied again or rejected.',
    ];
  }
  return null;
}

/**
 * Did an Apply of this draft start? The claim sets `applied_at` and nothing clears it, so an
 * applied draft and one whose Apply stopped both answer yes. The page reads it on a `failed`
 * draft to say Apply stopped before it finished, and to hide Apply and Reject (ruling 997).
 */
function applyStarted(draft: Pick<DraftRow, 'applied_at'>): boolean {
  return Boolean(draft.applied_at);
}

/**
 * Claude's Apply and Reject name the draft as it was shown (ruling 1045): its `updated_at` then.
 * Marie sees "4 Pools" in the chat; an edit in MyClash makes it 6 before her "yes". The draft
 * changed since it was shown, so the yes refuses before any claim or write. Absent (the page's
 * own Apply and Reject), nothing is compared.
 */
function assertAsShown(draft: Pick<DraftRow, 'updated_at'>, expectedUpdatedAt?: string) {
  if (expectedUpdatedAt !== undefined && draft.updated_at !== expectedUpdatedAt) {
    throw draftClosed('This draft changed since it was shown. Show it again.');
  }
}

/**
 * A bout of a schedule draft that overlaps another on its piste, at Apply: a code the page words
 * in EN and FR, and a sentence with no id.
 */
function scheduleCollision(): ConflictException {
  return new ConflictException({
    code: 'schedule_collision',
    message: 'A bout of this draft overlaps another on its piste.',
  });
}

/**
 * The id fields of each action kind. A referee's `role` is a skill id, text, so it is not here.
 */
const ID_FIELDS: Record<string, readonly string[]> = {
  generate_pools: ['tournamentId'],
  generate_bracket: ['tournamentId', 'poolPhaseId'],
  schedule_match: ['matchId', 'liceId'],
  assign_referee: ['userId', 'poolId', 'matchId'],
  rename_lice: ['liceId'],
  delete_lice: ['liceId'],
  link_venue: ['venueId'],
  update_tournament: ['tournamentId'],
  delete_tournament: ['tournamentId'],
  set_tournament_status: ['tournamentId'],
  // The ids inside their lists of people are their kind's own check (slice S6).
  register: ['tournamentId'],
  unregister: ['tournamentId'],
  // The ids of who goes on are the kind's own check too (slice S7).
  prepare_pool_round: ['tournamentId'],
  draw_pool_round: ['tournamentId'],
  // So are those of its referees (slice S8); a referee list draft names nobody but in its list.
  set_pool_crew: ['tournamentId', 'poolId'],
  // And those of the teams and their people (slice S9).
  save_teams: ['tournamentId'],
  delete_team: ['tournamentId', 'teamId'],
  draw_teams: ['tournamentId'],
  set_team_out: ['tournamentId', 'teamId'],
  refresh_team_ratings: ['tournamentId'],
};

/**
 * Refuse an id field that is not uuid-shaped, and lower-case, in place, each one it keeps.
 *
 * Marie tells the chat "put LSW-P2-M04 on Piste 2 at 14:30", and the model sends
 * `"matchId": "LSW-P2-M04"`. That is a round code, not an id. A uuid column refuses the whole
 * read for it (22P02), so Confirm showed Postgres's sentence. Refused here, the draft is `failed`
 * and the value never reaches a read. The database answers ids in lower case: an upper-case uuid
 * matched no row in Apply's checks (`assertMatchesBelongToEvent`), so the kept ids are lower-cased.
 * A field that is absent or not text is left to the required checks.
 */
function checkIds(action: Record<string, unknown>, errors: string[]) {
  const kind = String(action['kind']);
  const fields = Object.hasOwn(ID_FIELDS, kind) ? (ID_FIELDS[kind] ?? []) : [];
  for (const field of fields) {
    const value = action[field];
    if (typeof value !== 'string') continue;
    if (isUuidShape(value)) action[field] = value.toLowerCase();
    else errors.push(`${field} must be an id, not a name or a code`);
  }
}

/** An id the caller passed, lower-cased, or null when it is not uuid-shaped. */
const uuidOrNull = (value: unknown): string | null =>
  isUuidShape(value) ? value.toLowerCase() : null;

/** A `schedule_match` action as the placement owner takes it: the bout, its piste, its time. */
function schedulePlacement(action: Record<string, unknown>) {
  return {
    matchId: String(action['matchId']),
    liceId: String(action['liceId']),
    scheduledAt: String(action['scheduledAt']),
    // The organiser applies the draft: their hand placed it (ADR-020).
    pinned: true,
  };
}

interface EventRow {
  id: string;
  organization_id: string;
  name?: string | null;
}

interface DraftRow {
  id: string;
  event_id: string;
  tournament_id?: string | null;
  actor_user_id?: string | null;
  draft_type: AssistantDraftType;
  prompt: string;
  summary?: string | null;
  proposed_actions_json: Array<Record<string, unknown>>;
  /** The addresses of a people draft (`draft-emails.ts`): never answered, null once closed. */
  people_emails?: PeopleEmails | null;
  validation_state: Record<string, unknown>;
  status: DraftStatus;
  error?: string | null;
  conversation_id?: string | null;
  source?: string | null;
  applied_at?: string | null;
  created_at?: string;
  /** NOT NULL (0031), and every write to the row sets it: the claim matches on it. */
  updated_at: string;
  events?: { organization_id?: string | null } | null;
}

/**
 * Each action kind and the one draft type that holds it: the one owner of type ↔ kind (the save
 * and the draft check, `validateActions`, both read it). The chat's write tools are the first five;
 * the rest are Claude's own: the Event (slice S3), its pistes and venues (slice S4), a Tournament's
 * settings, delete and status (slice S5), people and their Registrations (slice S6), a later pool
 * round (slice S7), the referee list, the referees of a Pool, the plan of auto-assign and the
 * lock of the referees (slice S8), and the teams of a team Tournament (slice S9).
 */
const ACTION_KIND_TO_DRAFT_TYPE: Record<string, AssistantDraftType> = {
  create_tournament: 'tournament_config',
  generate_pools: 'pool_plan',
  generate_bracket: 'bracket_plan',
  schedule_match: 'schedule_grid',
  assign_referee: 'referee_assignments',
  update_event: 'event_settings',
  set_event_status: 'event_status',
  create_lices: 'lices_add',
  rename_lice: 'lice_rename',
  delete_lice: 'lice_delete',
  link_venue: 'venue_link',
  update_tournament: 'tournament_settings',
  delete_tournament: 'tournament_delete',
  set_tournament_status: 'tournament_status',
  add_people: 'people_add',
  register: 'registrations_add',
  unregister: 'registrations_remove',
  prepare_pool_round: 'pool_round_prepare',
  draw_pool_round: 'pool_round_draw',
  update_referees: 'referee_roster',
  set_pool_crew: 'pool_crew',
  auto_assign_referees: 'referee_auto_assign',
  lock_referee_plan: 'referee_lock',
  unlock_referee_plan: 'referee_unlock',
  save_teams: 'teams_save',
  delete_team: 'team_delete',
  draw_teams: 'team_draw',
  set_team_out: 'team_out',
  refresh_team_ratings: 'team_ratings_refresh',
};

/**
 * The draft type that holds actions of `kind`, or undefined for a kind no draft holds. An own key
 * only: `constructor` or `toString` would find Object.prototype's (the kind comes from a model's
 * tool call, through the chat or the MCP server, or from a draft's edited actions).
 */
const draftTypeHolding = (kind: unknown): AssistantDraftType | undefined =>
  Object.hasOwn(ACTION_KIND_TO_DRAFT_TYPE, String(kind))
    ? ACTION_KIND_TO_DRAFT_TYPE[String(kind)]
    : undefined;

/** What the draft check says of an action that its draft's type does not hold. */
const ONLY_KIND: Record<AssistantDraftType, string> = {
  tournament_config: 'Tournament drafts can only create tournaments',
  pool_plan: 'Pool drafts can only generate pools',
  bracket_plan: 'Bracket drafts can only generate brackets',
  schedule_grid: 'Schedule drafts can only schedule matches',
  referee_assignments: 'Referee drafts can only assign referees',
  event_settings: "Event settings drafts can only change the Event's settings",
  event_status: "Event status drafts can only change the Event's status",
  lices_add: 'Piste drafts can only add pistes',
  lice_rename: 'Piste rename drafts can only rename a piste',
  lice_delete: 'Piste delete drafts can only delete a piste',
  venue_link: 'Venue drafts can only link a venue to the Event',
  tournament_settings: "Tournament settings drafts can only change a Tournament's settings",
  tournament_delete: 'Tournament delete drafts can only delete a Tournament',
  tournament_status: "Tournament status drafts can only change a Tournament's status",
  people_add: 'People drafts can only add people to the Event',
  registrations_add: 'Registration drafts can only register people in a Tournament',
  registrations_remove: 'Registration removal drafts can only take people out of a Tournament',
  pool_round_prepare: 'Pool round drafts can only prepare a pool round',
  pool_round_draw: 'Draw drafts can only draw a pool round',
  referee_roster: "Referee list drafts can only change the Event's referee list",
  pool_crew: 'Pool referee drafts can only set the referees of a Pool',
  referee_auto_assign: 'Auto-assign drafts can only apply the plan of auto-assign',
  referee_lock: 'Referee lock drafts can only lock the referees',
  referee_unlock: 'Referee unlock drafts can only unlock the referees',
  teams_save: 'Team drafts can only save teams',
  team_delete: 'Team delete drafts can only delete a team',
  team_draw: 'Team draw drafts can only draw teams',
  team_out: 'Team status drafts can only take a team out or bring it back',
  team_ratings_refresh: 'Rating drafts can only read the ratings of the teams again',
};

/** The types whose new draft supersedes the older drafts of its own Tournament only (review M4). */
const PER_TOURNAMENT_TYPES: readonly AssistantDraftType[] = [
  'tournament_settings',
  'tournament_delete',
  'tournament_status',
  'registrations_add',
  'registrations_remove',
  'pool_round_prepare',
  'pool_round_draw',
  'pool_crew',
  'teams_save',
  'team_delete',
  'team_draw',
  'team_out',
  'team_ratings_refresh',
];

/** How a caller of `createDraftFromAction` names the draft it saves. */
export interface ActionDraftOptions {
  /** Who proposed it: the in-app chat, or Claude through the MCP server (call S). */
  source: 'chat' | 'mcp';
  conversationId?: string;
  summary?: string;
  tournamentId?: string | null;
  /** The row's prompt (NOT NULL). Default: the summary, else "<who> proposed: <kind>". */
  prompt?: string;
  /** Merged into the create audit row's payload (MCP: `via`, `clientId`, `clientName`). */
  auditExtra?: Record<string, unknown>;
}

/** How Claude's apply names the draft it applies: as it was shown, and who applies it. */
export interface ShownDraftOptions {
  /** The draft's `updated_at` when it was shown (`assertAsShown`). */
  expectedUpdatedAt?: string;
  /**
   * Merged into the audit row's payload, the applied or the updated one (MCP: `via`, `clientId`,
   * `clientName`).
   */
  auditExtra?: Record<string, unknown>;
  /**
   * Called once the claim landed. A throw after it is an Apply that stopped part-way: the draft is
   * closed for good, and `apply_draft` answers it so (ruling 997).
   */
  onClaimed?: () => void;
}

/**
 * The one draft type a list of actions makes (call T): at least one action, all of one
 * kind. A draft type allows one kind, so a mixed list is refused before anything is saved.
 * Claude's own kinds (slice S3, design §4b) are refused to any other source: the in-app chat's
 * model cannot draft them, whatever `kind` its tool arguments carry.
 */
function draftTypeOf(
  actions: Array<Record<string, unknown>>,
  source: ActionDraftOptions['source'],
) {
  const kinds = [...new Set(actions.map((action) => String(action['kind'])))];
  if (kinds.length === 0) throw new BadRequestException('A draft needs at least one action');
  if (kinds.length > 1) {
    throw new BadRequestException(`A draft holds actions of one kind, not ${kinds.join(', ')}`);
  }
  const kind = kinds[0] as string;
  const draftType = draftTypeHolding(kind);
  if (!draftType || (source !== 'mcp' && isClaudeDraftType(draftType))) {
    throw new BadRequestException(`Unsupported action: ${kind}`);
  }
  return { kind, draftType };
}

interface ParsedAIDraft {
  summary: string;
  actions: Array<Record<string, unknown>>;
  warnings: string[];
}

const FEATURE = 'organizer_tournament_assistant';

@Injectable()
export class OrganizerAIAssistantService {
  private readonly logger = new Logger(OrganizerAIAssistantService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly aiUsage: AIUsageService,
    private readonly organizations: OrganizationsService,
    private readonly events: EventsService,
    private readonly phases: PhasesService,
    private readonly placement: MatchPlacementService,
    private readonly refereeBoard: AssignmentBoardService,
    private readonly boutWrites: BoutWritesService,
    // The owners of an Event's pistes and venues: Claude's piste drafts apply through them (S4).
    private readonly lices: LicesService,
    private readonly venues: VenuesService,
    // The owners of an Event's roster and of its Tournaments' entries: Claude's people drafts
    // apply through them (S6).
    private readonly persons: PersonsService,
    private readonly registrations: RegistrationsService,
    private readonly assignments: AssignmentsService,
    // The owner of the referee list: Claude's drafts of it apply through it (S8).
    private readonly qualifications: QualificationsService,
    // The owner of the lock, which tells the referees: Claude's lock and unlock apply through it (S8).
    private readonly refereeLock: RefereeLockService,
    // The owners of the teams: Claude's drafts of them are checked and applied through them (S9).
    private readonly teams: TeamsService,
    private readonly teamRosters: TeamRostersService,
    private readonly teamDraw: TeamDrawService,
    private readonly teamStatus: TeamStatusService,
    private readonly teamComposition: TeamCompositionService,
  ) {}

  /** The owners Claude's row drafts are checked against and applied through (S4 to S9). */
  private rowOwners(): RowOwners {
    const { lices, venues, events, persons, registrations, assignments, boutWrites } = this;
    const { qualifications, refereeBoard, refereeLock } = this;
    const { teams, teamRosters, teamDraw, teamStatus, teamComposition } = this;
    return {
      ...{ lices, venues, events, persons, registrations, assignments, boutWrites },
      ...{ qualifications, refereeBoard, refereeLock },
      ...{ teams, teamRosters, teamDraw, teamStatus, teamComposition },
    };
  }

  async createDraft(eventId: string, actorUserId: string, dto: CreateOrganizerAIDraftDto) {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');
    await assertTournamentsBelongToEvent(this.supabase.service, eventId, [dto.tournamentId]);
    await this.assertOrganizerAIKey(event.organization_id);

    const result = await this.aiUsage.generateWithCap(event.organization_id, eventId, FEATURE, {
      system: this.systemPrompt(dto.draftType),
      user: this.userPrompt(event, dto),
      model: 'default',
      maxTokens: 1800,
      temperature: 0.2,
    });

    const parsed = this.parseAIResult(result.text);
    const validation = parsed.ok
      ? this.validateActions(dto.draftType, parsed.value.actions)
      : { ok: false, warnings: [], errors: [parsed.error] };

    const status: DraftStatus = parsed.ok && validation.ok ? 'ready' : 'failed';
    const row = {
      event_id: eventId,
      tournament_id: dto.tournamentId ?? null,
      actor_user_id: actorUserId,
      draft_type: dto.draftType,
      prompt: dto.prompt.trim(),
      summary: parsed.ok ? parsed.value.summary : null,
      proposed_actions_json: parsed.ok ? parsed.value.actions : [],
      validation_state: {
        ok: validation.ok,
        warnings: parsed.ok ? [...parsed.value.warnings, ...validation.warnings] : [],
        errors: validation.errors,
      },
      status,
      error: status === 'failed' ? validation.errors.join('; ') : null,
      ai_usage_feature: FEATURE,
    };

    const data = await this.insertDraft(row);

    await this.audit(actorUserId, eventId, 'event.ai_assistant_draft_created', data.id, {
      draftType: dto.draftType,
      status,
      tournamentId: dto.tournamentId ?? null,
    });

    return this.draftView(eventId, data);
  }

  private async insertDraft(row: Record<string, unknown>): Promise<DraftRow> {
    const { data, error } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .insert(row)
      .select('*')
      .single();
    if (error || !data)
      throw databaseFailed('the write of organizer_ai_assistant_drafts', error ?? {});
    return data as DraftRow;
  }

  /**
   * Create a pending draft from already-structured write actions, all of one kind.
   * Used by the organizer chatbot (one write tool call → one draft) and by Claude
   * through the MCP server (one draft tool call → one draft of one or several
   * actions), reusing the same validation + confirm/apply lifecycle as the form
   * flow. The draft is `ready` when it validates and `failed` otherwise; the
   * organiser confirms it via `applyDraft`.
   */
  async createDraftFromAction(
    eventId: string,
    actorUserId: string,
    actions: Array<Record<string, unknown>>,
    opts: ActionDraftOptions,
  ) {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');

    const { kind, draftType } = draftTypeOf(actions, opts.source);
    const validation = this.validateActions(draftType, actions, opts.source);
    const status: DraftStatus = validation.ok ? 'ready' : 'failed';
    const tournamentId = await this.draftTournament(eventId, actions, opts.tournamentId);
    const stored = splitDraftEmails(actions);

    const chat = opts.source === 'chat';
    const row = {
      event_id: eventId,
      tournament_id: tournamentId,
      actor_user_id: actorUserId,
      draft_type: draftType,
      prompt: opts.prompt ?? opts.summary ?? `${chat ? 'Chatbot' : 'Claude'} proposed: ${kind}`,
      summary: opts.summary ?? null,
      proposed_actions_json: stored.actions,
      // A draft its check refused can never be applied: it keeps no address (ruling 1061.2).
      people_emails: validation.ok ? stored.emails : null,
      validation_state: validation,
      status,
      error: status === 'failed' ? validation.errors.join('; ') : null,
      // Call D: a draft from Claude spends no AI usage of ours; the column keeps its default.
      ...(chat ? { ai_usage_feature: 'organizer_chat' } : {}),
      source: opts.source,
      conversation_id: opts.conversationId ?? null,
    };
    const data = await this.insertDraft(row);

    await this.audit(actorUserId, eventId, 'event.ai_assistant_draft_created', data.id, {
      ...opts.auditExtra,
      draftType,
      status,
      source: opts.source,
      conversationId: opts.conversationId ?? null,
    });
    await this.supersedeClaudeDrafts(data, actorUserId, opts.auditExtra);

    return this.draftView(eventId, data);
  }

  /**
   * A new ready draft from Claude, once saved, supersedes the same person's older open drafts
   * from Claude of its type at the Event (design §4b). Marie asks Claude for 4 Pools, lets the
   * confirmation expire, then asks for 6: the 4-Pools draft is rejected, so no draft she was shown
   * and did not answer stays appliable. The page and the history show it rejected, each with its
   * audit row naming the app. A new draft refused by its check, or a save that failed, gives her
   * nothing to say yes to, so it leaves the older drafts open.
   *
   * A Tournament's own drafts supersede per Tournament (review M4): "publish the Longsword Open and
   * the Sabre Open" keeps two drafts, one each.
   *
   * The race it accepts: two saves of one type by one person at once each save, then each rejects
   * every open draft but its own, so both new drafts may end rejected. A yes to either refuses as
   * closed and she asks again: no draft she did not answer stays appliable.
   */
  private async supersedeClaudeDrafts(
    saved: DraftRow,
    actorUserId: string,
    auditExtra?: Record<string, unknown>,
  ) {
    if (saved.source !== 'mcp' || saved.status !== 'ready') return;
    const now = new Date().toISOString();
    let older = this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .update({
        status: 'rejected',
        rejected_at: now,
        rejected_by_user_id: actorUserId,
        people_emails: null,
        updated_at: now,
      })
      .eq('event_id', saved.event_id)
      .eq('actor_user_id', actorUserId)
      .eq('source', 'mcp')
      .eq('draft_type', saved.draft_type);
    // A ready draft of these types names its Tournament (its action's `tournamentId`).
    if (PER_TOURNAMENT_TYPES.includes(saved.draft_type)) {
      older = older.eq('tournament_id', saved.tournament_id);
    }
    const { data, error } = await older
      .in('status', OPEN_STATUSES)
      .is('applied_at', null)
      .neq('id', saved.id)
      .select('id');
    if (error) throw databaseFailed('the write of organizer_ai_assistant_drafts', error);
    for (const { id } of (data ?? []) as Array<{ id: string }>) {
      await this.audit(actorUserId, saved.event_id, 'event.ai_assistant_draft_updated', id, {
        ...auditExtra,
        status: 'rejected',
        draftType: saved.draft_type,
        reason: 'superseded',
      });
    }
  }

  /**
   * The Tournament a draft from actions is about: the caller's, else its first action's. Every
   * action's own Tournament is checked as well: the ids may be the model's own tool arguments,
   * and each is checked like any caller's. An id that is not uuid-shaped is left out: the draft
   * check refused it already (`checkIds`), and a uuid column refuses the whole read for it.
   */
  private async draftTournament(
    eventId: string,
    actions: Array<Record<string, unknown>>,
    stored: string | null | undefined,
  ): Promise<string | null> {
    const named = actions.map((action) => uuidOrNull(action['tournamentId']));
    const tournamentId = uuidOrNull(stored) ?? named[0] ?? null;
    await assertTournamentsBelongToEvent(this.supabase.service, eventId, [tournamentId, ...named]);
    return tournamentId;
  }

  async listDrafts(eventId: string, actorUserId: string) {
    const event = await this.getEvent(eventId);
    await this.organizations.assertOrgRole(event.organization_id, actorUserId, 'admin');
    const { data, error } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .select('*')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw databaseFailed('the read of organizer_ai_assistant_drafts', error);
    return this.draftViews(eventId, (data ?? []) as DraftRow[]);
  }

  async getDraft(eventId: string, draftId: string, actorUserId: string) {
    const draft = await this.getDraftRow(eventId, draftId);
    await this.assertDraftAccess(draft, actorUserId);
    return this.draftView(eventId, draft);
  }

  /**
   * The Event's drafts of `ids`, by id, as `getDraft` answers each: the chat's proposals. The
   * caller has checked the actor (the chat asks org admin first, as `assertDraftAccess`).
   */
  async draftsById(eventId: string, ids: string[]) {
    const { data, error } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .select('*')
      .eq('event_id', eventId)
      .in('id', ids);
    if (error) throw databaseFailed('the read of organizer_ai_assistant_drafts', error);
    const views = await this.draftViews(eventId, (data ?? []) as DraftRow[]);
    return new Map(views.map((view) => [view.id as string, view]));
  }

  async updateDraft(
    eventId: string,
    draftId: string,
    actorUserId: string,
    dto: UpdateOrganizerAIDraftDto,
    opts: Omit<ShownDraftOptions, 'onClaimed'> = {},
  ) {
    const { expectedUpdatedAt } = opts;
    const draft = await this.getDraftRow(eventId, draftId);
    await this.assertDraftAccess(draft, actorUserId);
    const closed = closedReason(draft);
    if (closed) throw draftClosed(...closed);
    assertAsShown(draft, expectedUpdatedAt);

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (dto.summary !== undefined) updates['summary'] = dto.summary;
    if (dto.proposedActions !== undefined) {
      assertActionsEditable(draft.draft_type, dto.proposedActions);
      const validation = this.validateActions(draft.draft_type, dto.proposedActions, draft.source);
      updates['proposed_actions_json'] = dto.proposedActions;
      updates['validation_state'] = validation;
      updates['status'] = validation.ok ? (dto.status ?? 'ready') : 'failed';
      updates['error'] = validation.ok ? null : validation.errors.join('; ');
    }
    if (dto.validationState !== undefined) updates['validation_state'] = dto.validationState;
    if (dto.status === 'rejected') {
      updates['status'] = 'rejected';
      updates['rejected_at'] = new Date().toISOString();
      updates['rejected_by_user_id'] = actorUserId;
      updates['people_emails'] = null;
    }

    const data = await this.writeOpenDraft(eventId, draftId, updates, expectedUpdatedAt);

    await this.audit(actorUserId, eventId, 'event.ai_assistant_draft_updated', draftId, {
      ...opts.auditExtra,
      status: updates['status'] ?? draft.status,
      draftType: draft.draft_type,
    });

    return this.draftView(eventId, data);
  }

  /**
   * The write of an edit or a Reject, on a row still open. The read before it and this write are
   * two requests: an Apply or a Reject in another tab may close the draft between them. The write
   * then matches no row and refuses. With `expectedUpdatedAt` (Claude's reject), an edit landing
   * between the two empties it too.
   */
  private async writeOpenDraft(
    eventId: string,
    draftId: string,
    updates: Record<string, unknown>,
    expectedUpdatedAt?: string,
  ): Promise<DraftRow> {
    let write = this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .update(updates)
      .eq('id', draftId)
      .eq('event_id', eventId)
      .in('status', OPEN_STATUSES)
      .is('applied_at', null);
    if (expectedUpdatedAt !== undefined) write = write.eq('updated_at', expectedUpdatedAt);
    const { data, error } = await write.select('*').maybeSingle();
    if (error) throw databaseFailed('the write of organizer_ai_assistant_drafts', error);
    if (!data) throw draftClosed('This draft is already applied or rejected.');
    return data as DraftRow;
  }

  async applyDraft(
    eventId: string,
    draftId: string,
    actorUserId: string,
    opts: ShownDraftOptions = {},
  ) {
    // The addresses, read before the claim wipes them (ruling 1053).
    const draft = withDraftEmails(await this.getDraftRow(eventId, draftId));
    await this.assertDraftAccess(draft, actorUserId);
    await this.assertAppliable(eventId, draft, actorUserId, opts.expectedUpdatedAt);
    await this.claimDraft(draft, actorUserId);
    opts.onClaimed?.();

    // NOTE: applyAction dispatches to separate services (createTournament,
    // generatePools, …) that each write via stateless PostgREST calls, so a
    // single DB transaction can't span them. Instead of leaving a mid-loop
    // failure reading 'applied' (the claim's status) or 'ready' (a retry would
    // re-apply the already-applied actions and duplicate them), we mark the
    // draft 'failed' with how far it got — an explicit state the organizer can
    // inspect (`markApplyFailed`).
    const appliedResults = [];
    try {
      if (draft.draft_type === 'schedule_grid') {
        appliedResults.push(...(await this.applySchedule(eventId, draft)));
      } else {
        for (const action of draft.proposed_actions_json) {
          appliedResults.push(await this.applyAction(eventId, actorUserId, action, draft.source));
        }
      }
    } catch (err) {
      await this.markApplyFailed(draft, actorUserId, appliedResults.length, err);
      throw err;
    }

    await this.audit(actorUserId, eventId, 'event.ai_assistant_draft_applied', draftId, {
      ...opts.auditExtra,
      draftType: draft.draft_type,
      actionCount: draft.proposed_actions_json.length,
      source: draft.source ?? 'form',
      conversationId: draft.conversation_id ?? null,
    });

    const report = draftReportOf(appliedResults);
    return { id: draftId, status: 'applied', appliedResults, ...(report ? { report } : {}) };
  }

  /** Every refusal of an Apply before its claim: the draft then stays as it was. */
  private async assertAppliable(
    eventId: string,
    draft: DraftRow,
    actorUserId: string,
    expectedUpdatedAt?: string,
  ) {
    const closed = closedReason(draft);
    if (closed) throw draftClosed(...closed);
    assertAsShown(draft, expectedUpdatedAt);
    if (draft.status !== 'ready') throw new BadRequestException('Only ready drafts can be applied');

    // A bracket or Pools draft saved before its form check is refused here by its code, before the
    // claim, so it stays open (ruling 997); the validation below would refuse it in English only.
    for (const action of draft.proposed_actions_json) {
      if (action['kind'] === 'generate_bracket') bracketDraftRequest(action);
      if (action['kind'] === 'generate_pools') poolsDraftNumbers(action);
    }
    // A draft saved before an id check existed is refused here, before any read with its ids. The
    // check also lower-cases the ids in place, so every read below names them as the rows do.
    const validation = this.validateActions(
      draft.draft_type,
      draft.proposed_actions_json,
      draft.source,
    );
    if (!validation.ok) throw new BadRequestException(validation.errors.join('; '));
    await this.assertPlacementsFit(eventId, draft);
    await assertEventDraftFits(this.supabase.service, eventId, draft.proposed_actions_json);
    const actions = draft.proposed_actions_json;
    const owners = this.rowOwners();
    await assertRowDraftFits(this.supabase.service, owners, eventId, actorUserId, actions);
  }

  /** The stored kind of one of this Event's Tournaments. It throws when the read finds none. */
  private async tournamentKind(eventId: string, tournamentId: string): Promise<EntrantKind> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, entrant_kind')
      .eq('event_id', eventId)
      .in('id', [tournamentId]);
    if (error) throw databaseFailed('the read of tournaments', error);
    return storedKind((data as Array<{ entrant_kind?: unknown }> | null)?.[0]?.entrant_kind);
  }

  /**
   * The failure mark of an Apply whose claim landed, after `applied` of its actions completed.
   * The claim's `applied_at` and `applied_by_user_id` stay, so the draft stays closed (ruling
   * 997, `closedReason`), even when `applied` is 0: an action that did not complete may still
   * have written part of its work (a schedule batch writes row by row), and a second Apply would run
   * that again. Generate Pools (0348) and Generate Bracket (0351) write all or nothing, but another
   * action of the draft may have written, and either one may have landed with its answer lost (ruling
   * 1088): a second Apply would press again.
   *
   * The draft's page and the Platform log show the stored reason, so it is a refusal's words or
   * ours, never a message from below (`storedReason`): a failed read's can hold a value.
   *
   * The race: the claim wrote `applied`, and no other path writes an `applied` row. The write
   * matches that status too, with the id and the Event, so it cannot touch a row another path
   * changed since the claim.
   */
  private async markApplyFailed(
    draft: DraftRow,
    actorUserId: string,
    applied: number,
    err: unknown,
  ) {
    const total = draft.proposed_actions_json.length;
    const message = storedReason(err);
    const { error: markError } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .update({
        status: 'failed',
        error: `Partially applied ${applied}/${total} action(s) before failing: ${message}`,
        updated_at: new Date().toISOString(),
      })
      .eq('id', draft.id)
      .eq('event_id', draft.event_id)
      .eq('status', 'applied');
    // Logged, never thrown: the action's own error is the one the organiser needs.
    if (markError) this.logger.error(`Draft ${draft.id} not marked failed: ${markError.message}`);
    await this.audit(
      actorUserId,
      draft.event_id,
      'event.ai_assistant_draft_apply_failed',
      draft.id,
      { draftType: draft.draft_type, appliedCount: applied, totalActions: total, error: message },
    );
  }

  /**
   * A schedule draft's placements, checked together before the claim and any write. Two bouts of
   * one draft on one piste at one time, or a bout on a piste the board has filled since the
   * draft, used to move the first bouts for real and fail on the next: the draft ended `failed`,
   * partly applied, and could not be applied again. Checked first, by the placement owner with
   * `checkOnly` (it writes nothing), a collision or another Event's Match refuses the Apply and
   * the draft stays `ready`, nothing moved.
   *
   * The window: the board can still change between this check and the write. The write's own
   * check (`applySchedule`) then refuses before any bout moves, and the draft is marked failed.
   */
  private async assertPlacementsFit(eventId: string, draft: DraftRow) {
    if (draft.draft_type !== 'schedule_grid') return;
    const placements = draft.proposed_actions_json.map(schedulePlacement);
    const matchIds = placements.map((placement) => placement.matchId);
    await assertMatchesBelongToEvent(this.supabase.service, eventId, matchIds);
    await this.placeSchedule(eventId, placements, { checkOnly: true });
  }

  /**
   * The placement owner, called for a schedule draft. Its collision 409 names a Match by its id
   * (`liceCollisionMessage`), and the page would show it: Apply refuses a collision in its own
   * words instead (`scheduleCollision`). Any other refusal stays as the owner threw it.
   */
  private async placeSchedule(...args: Parameters<MatchPlacementService['placeMatches']>) {
    try {
      await this.placement.placeMatches(...args);
    } catch (err) {
      // A bout that has started is refused by its own code, which the page words.
      if (err instanceof ConflictException && !isBoutStarted(err)) throw scheduleCollision();
      throw err;
    }
  }

  /**
   * A schedule draft's placements, written in ONE call to the placement owner, as the schedule
   * board writes a batch. Marie is 30 minutes late on Piste 2 and moves M01 14:00→14:30, M02
   * 14:30→15:00 and M03 15:00→15:30. The batch check leaves every bout of the batch out by its
   * old place, so it passes; written one action at a time, M01 alone met M02, still at 14:30,
   * and the Apply failed. One call checks the batch again and then writes it whole.
   *
   * Not atomic: the owner writes row by row (`allSettled`). After its check passes, a row fails
   * only on a database error, and the owner's refusal then says "k/N placements applied" itself.
   */
  private async applySchedule(eventId: string, draft: DraftRow) {
    const placements = draft.proposed_actions_json.map(schedulePlacement);
    await this.placeSchedule(eventId, placements);
    return placements.map(({ matchId }) => ({ kind: 'schedule_match', result: { id: matchId } }));
  }

  /**
   * Ruling 996: a draft applies once. Marie has the page open in two tabs and presses Apply in
   * both a second apart. Both reads find the draft `ready`, so the `ready` check alone let the
   * actions run twice. The claim is one conditional write: only one Apply still finds the row
   * `ready`, and the other refuses before it runs any action.
   *
   * The claim also matches the `updated_at` the Apply read. Every edit writes `updated_at`, so
   * an edit in another tab between the read and the claim (4 Pools made 6) empties the claim:
   * the Apply refuses rather than run the 4 Pools it read under a row that says 6 ran.
   *
   * The window: the status CHECK (0031) has no in-between value, so the claim writes `applied`
   * at once. From the claim until the last action ends, the row reads `applied` while its
   * actions still run. A failed action turns it `failed` (`markApplyFailed`). A crash leaves the
   * row `applied` with no error: a process killed between the claim and the end, or a failure
   * write that itself fails (logged). The draft stays closed either way.
   */
  private async claimDraft(draft: DraftRow, actorUserId: string) {
    const now = new Date().toISOString();
    const { data, error } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .update({
        status: 'applied',
        applied_at: now,
        applied_by_user_id: actorUserId,
        people_emails: null,
        updated_at: now,
      })
      .eq('id', draft.id)
      .eq('event_id', draft.event_id)
      .eq('status', 'ready')
      .eq('updated_at', draft.updated_at)
      .select('id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of organizer_ai_assistant_drafts', error);
    if (!data)
      throw draftClosed(
        'This draft changed since it was opened. Reload it to see where it stands.',
      );
  }

  private async applyAction(
    eventId: string,
    actorUserId: string,
    action: Record<string, unknown>,
    source: DraftSource,
  ) {
    const kind = action['kind'];
    if (kind === 'create_tournament') {
      // The request the draft check parsed: Claude's whole create set, or the chat's five fields.
      const dto = createTournamentDto(action, source);
      return { kind, result: await this.events.createTournament(eventId, dto, actorUserId) };
    }
    if (kind === 'generate_pools') {
      await assertTournamentsBelongToEvent(this.supabase.service, eventId, [
        String(action['tournamentId']),
      ]);
      const entrantKind = await this.tournamentKind(eventId, String(action['tournamentId']));
      // The numbers as the Pools form takes them (`pools-draft-request.ts`).
      const { poolCount, targetSize, seed } = poolsDraftNumbers(action);
      const result = await this.boutWrites.generatePools(
        String(action['tournamentId']),
        {
          poolCount,
          targetSize,
          // A team Tournament takes a spread, and the draw seed only with `random`; it takes no
          // club or rating rule (`teamDrawOf` refuses each). Absent keys, not `undefined` ones.
          ...(entrantKind === 'team'
            ? teamSpreadFields(action['teamSpread'], seed)
            : {
                enforceSchoolSeparation: this.optionalBoolean(action['enforceSchoolSeparation']),
                enforceSkillBalance: this.optionalBoolean(action['enforceSkillBalance']),
                seed,
              }),
          // NEVER read `discardScoredResults` from `action`.
          //
          // Every other field here comes from the model's output (its numbers
          // within the form's rules), because the worst a wrong one does is make
          // badly-shaped pools an operator can regenerate. This one is different: it accepts the
          // PERMANENT deletion of fought bouts and their exchanges. Plumbing it
          // would let a confused or prompt-injected model destroy results with
          // no human in the loop, and the failure leaves nothing to recover from.
          //
          // Hardcoded 0, so a scored phase gives the assistant the same 409
          // an operator gets. Discarding fought results stays a human decision,
          // taken on a surface where the count is on screen.
          discardScoredResults: 0,
        },
        Boolean(action['force']),
        actorUserId,
      );
      return { kind, result };
    }
    if (kind === 'generate_bracket') {
      await assertTournamentsBelongToEvent(this.supabase.service, eventId, [
        String(action['tournamentId']),
      ]);
      // The door is told who applied. The request never carries
      // `discardScoredResults`, as for Pools above: a bracket with a fought
      // bout is refused for everybody here (ruling 284).
      const result = await this.phases.generateBracket(
        String(action['tournamentId']),
        bracketDraftRequest(action),
        Boolean(action['force']),
        actorUserId,
      );
      return { kind, result };
    }
    // `schedule_match` is not here: a schedule draft is written whole (`applySchedule`).
    if (kind === 'assign_referee')
      return { kind, result: await this.assignReferee(eventId, action) };
    if (isEventActionKind(kind)) {
      const db = this.supabase.service;
      return {
        kind,
        result: await applyEventAction(db, this.events, eventId, actorUserId, action),
      };
    }
    if (isRowActionKind(kind)) {
      const db = this.supabase.service;
      const owners = this.rowOwners();
      return { kind, result: await applyRowAction(db, owners, eventId, actorUserId, action) };
    }
    throw new BadRequestException(`Unsupported draft action: ${String(kind)}`);
  }

  /**
   * `assign_referee`: one person on one role of a whole Pool or of one bout, never both. The
   * draft DSL calls the person "userId"; post-0063 it is the `global_persons.id`. She replaces
   * whoever holds the role there (slice S8, L6): the insert beside him left two holders.
   */
  private async assignReferee(eventId: string, action: Record<string, unknown>) {
    if (typeof action['poolId'] === 'string') {
      await this.assertPoolBelongsToEvent(eventId, action['poolId']);
    }
    if (typeof action['matchId'] === 'string') {
      await assertMatchesBelongToEvent(this.supabase.service, eventId, [action['matchId']]);
    }
    const poolId = typeof action['poolId'] === 'string' ? action['poolId'] : null;
    const matchId = typeof action['matchId'] === 'string' ? action['matchId'] : null;
    if ((poolId === null) === (matchId === null)) {
      throw new BadRequestException(
        'A referee assignment must name exactly one of poolId or matchId',
      );
    }

    // The one referee checker (ADR-016), and the assistant never confirms (W1 ruling 3):
    // Impossible and Discouraged are both refused, and the organiser assigns by hand to
    // go ahead. The refusal's message names each reason: it is all the failed draft keeps.
    const personId = String(action['userId']);
    const role = String(action['role']);
    if (poolId) {
      return this.refereeBoard.setPoolRole(eventId, { poolId, role, personId, confirm: false });
    }
    return this.refereeBoard.setBoutRole(eventId, {
      matchId: matchId as string,
      role,
      personId,
      confirm: false,
    });
  }

  /**
   * The draft check: every action of the draft's one kind (`ACTION_KIND_TO_DRAFT_TYPE`), and each
   * action's shape; Claude's Event drafts hold one action. An edit of the actions (the PATCH) runs
   * it too, so it cannot put another kind into a draft, nor an Event setting the kind does not
   * allow, nor a second Event action.
   */
  private validateActions(
    draftType: AssistantDraftType,
    actions: Array<Record<string, unknown>>,
    source?: DraftSource,
  ) {
    const errors: string[] = [];
    const warnings: string[] = [];
    if (!Array.isArray(actions) || actions.length === 0) errors.push('Draft must contain actions');
    if (isClaudeDraftType(draftType) && actions.length > 1) errors.push(ONE_EVENT_ACTION);

    for (const action of actions) {
      if (draftTypeHolding(action['kind']) !== draftType) errors.push(ONLY_KIND[draftType]);
      this.validateActionShape(action, errors, source);
    }

    return { ok: errors.length === 0, warnings, errors };
  }

  /**
   * The action contract, in the words the model actually sees.
   *
   * Deliberately adjacent to `validateActionShape` below: that method is the
   * enforcement, this is the ONLY description the model ever gets, and when the
   * two disagree the model cannot win — it emits what it was told and the draft
   * fails validation.
   *
   * Which is exactly what happened. Until this existed the prompt said only
   * "return JSON with keys: summary, actions, warnings" and never mentioned
   * `kind` or any field, so the model had to guess a schema it had never been
   * shown. Every `tournament_config` draft came back
   * `Unsupported draft action: undefined`. The code-fence defect had been
   * masking this one: fix the parser and the drafts merely failed one step
   * later.
   *
   * The contract is a subset of what a draft may hold: Claude's drafts of a Tournament hold more
   * (`tournament-create-action.ts`, review M6), and only they are read for it. Every field the
   * contract names is checked by `validateActionShape` and applied by `applyAction`.
   *
   * Keyed by the form's types only (`OrganizerAIDraftType`), on purpose: Claude's own types
   * (`CLAUDE_DRAFT_TYPES`, slice S3) have no contract, so the in-app model is never told of them.
   */
  private static readonly ACTION_CONTRACT: Record<OrganizerAIDraftType, string> = {
    tournament_config:
      '{"kind":"create_tournament","name":<string>,"slug":<lowercase-hyphenated string>,' +
      '"weapon":<string, optional>,"rulesetCode":<string, optional, default "TF_v1">,' +
      `"format":<one of ${FORMAT_CARD_IDS.map((id) => `"${id}"`).join('|')}, optional, ` +
      'default "pools-single">}',
    pool_plan:
      '{"kind":"generate_pools","tournamentId":<string>, plus at least one of ' +
      '"poolCount":<number> or "targetSize":<number>; optional ' +
      '"enforceSchoolSeparation":<boolean>,"enforceSkillBalance":<boolean>,"seed":<number>. ' +
      'A team tournament instead takes "teamSpread":"seed"|"random"|"rating" (required), and "seed":<number> ' +
      'only with "random"; it takes no enforceSchoolSeparation or enforceSkillBalance}',
    bracket_plan:
      '{"kind":"generate_bracket","tournamentId":<string>; optional ' +
      '"phaseType":"single_elim"|"double_elim","qualifyCount":<number>,' +
      '"bracketSize":<number>,"poolPhaseId":<string>. ' +
      "No phaseType: the Tournament format's ending, refused when the format has no bracket. " +
      'A team tournament takes "single_elim" only, never "double_elim"}',
    schedule_grid:
      '{"kind":"schedule_match","matchId":<string>,"liceId":<string>,' +
      '"scheduledAt":<ISO-8601 timestamp>}',
    referee_assignments:
      '{"kind":"assign_referee","userId":<person id>,"role":<string>, plus exactly one of ' +
      '"poolId":<string> or "matchId":<string>}',
  };

  private validateActionShape(
    action: Record<string, unknown>,
    errors: string[],
    source?: DraftSource,
  ) {
    const kind = action['kind'];
    if (kind === 'create_tournament') {
      errors.push(...createTournamentFaults(action, source));
    } else if (kind === 'generate_pools') {
      if (!this.nonEmpty(action['tournamentId']))
        errors.push('Pool draft tournamentId is required');
      if (action['poolCount'] === undefined && action['targetSize'] === undefined) {
        errors.push('Pool draft requires poolCount or targetSize');
      }
      const fault = poolsDraftFault(action);
      if (fault) errors.push(fault);
    } else if (kind === 'generate_bracket') {
      if (!this.nonEmpty(action['tournamentId'])) {
        errors.push('Bracket draft tournamentId is required');
      }
      const fault = bracketDraftFault(action);
      if (fault) errors.push(fault);
    } else if (kind === 'schedule_match') {
      if (!this.nonEmpty(action['matchId'])) errors.push('Schedule matchId is required');
      if (!this.nonEmpty(action['liceId'])) errors.push('Schedule liceId is required');
      if (!this.nonEmpty(action['scheduledAt'])) errors.push('Schedule scheduledAt is required');
    } else if (kind === 'assign_referee') {
      if (!this.nonEmpty(action['userId'])) errors.push('Referee userId is required');
      if (!this.nonEmpty(action['role'])) errors.push('Referee role is required');
      if (!this.nonEmpty(action['poolId']) && !this.nonEmpty(action['matchId'])) {
        errors.push('Referee assignment requires poolId or matchId');
      }
    } else if (isEventActionKind(kind)) {
      errors.push(...eventActionFaults(action));
    } else if (isRowActionKind(kind)) {
      errors.push(...rowActionFaults(action));
    } else {
      errors.push(`Unsupported draft action: ${String(kind)}`);
    }
    checkIds(action, errors);
  }

  private parseAIResult(
    text: string,
  ): { ok: true; value: ParsedAIDraft } | { ok: false; error: string } {
    // Tolerant of the code fence models add even when told not to. A bare
    // JSON.parse here meant every draft landed `failed` with no actions — see
    // `common/model-json.ts`.
    const parsed = parseModelJson<Partial<ParsedAIDraft>>(text);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    if (!Array.isArray(parsed.value.actions)) {
      return { ok: false, error: 'Missing actions array' };
    }
    return {
      ok: true,
      value: {
        summary: typeof parsed.value.summary === 'string' ? parsed.value.summary : '',
        actions: parsed.value.actions,
        warnings: Array.isArray(parsed.value.warnings)
          ? parsed.value.warnings.filter(
              (warning): warning is string => typeof warning === 'string',
            )
          : [],
      },
    };
  }

  private async getEvent(eventId: string): Promise<EventRow> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('id, organization_id, name')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    if (!data) throw new NotFoundException(`Event ${eventId} not found`);
    return data as EventRow;
  }

  private async assertOrganizerAIKey(orgId: string) {
    const { data, error } = await this.supabase.service
      .from('organization_ai_keys')
      .select('id')
      .eq('organization_id', orgId)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organization_ai_keys', error);
    if (!data) throw new NotFoundException('No AI provider configured for this organization');
  }

  private async assertPoolBelongsToEvent(eventId: string, poolId: string) {
    const { data, error } = await this.supabase.service
      .from('pools')
      .select('id, phases(tournaments(event_id))')
      .eq('id', poolId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of pools', error);
    const phase = (
      data as { phases?: { tournaments?: { event_id?: string } | null } | null } | null
    )?.phases;
    if (phase?.tournaments?.event_id !== eventId) {
      throw new BadRequestException('Pool must belong to this event');
    }
  }

  private async getDraftRow(eventId: string, draftId: string): Promise<DraftRow> {
    const { data, error } = await this.supabase.service
      .from('organizer_ai_assistant_drafts')
      .select('*, events(organization_id)')
      .eq('id', draftId)
      .eq('event_id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organizer_ai_assistant_drafts', error);
    if (!data) throw new NotFoundException(`AI assistant draft ${draftId} not found`);
    return data as DraftRow;
  }

  private async assertDraftAccess(draft: DraftRow, actorUserId: string) {
    const orgId = draft.events?.organization_id;
    if (!orgId) throw new BadRequestException('Draft organization could not be resolved');
    await this.organizations.assertOrgRole(orgId, actorUserId, 'admin');
  }

  private systemPrompt(draftType: OrganizerAIDraftType) {
    return [
      'You are the MyClash organizer tournament setup assistant.',
      'Return strict JSON only with keys: summary, actions, warnings.',
      // Belt to the parser's braces: `parseModelJson` strips a fence anyway,
      // but asking lowers the rate rather than relying wholly on recovery.
      'Output the raw JSON object only — no markdown code fence, no prose around it.',
      'Never invent IDs. Use IDs present in the organizer context.',
      `Draft type: ${draftType}.`,
      // Without this the model has to guess a schema it has never been shown,
      // and every draft failed validation on `kind`. See ACTION_CONTRACT.
      `Every entry of "actions" must match exactly this shape for this draft type: ${
        OrganizerAIAssistantService.ACTION_CONTRACT[draftType]
      }`,
      'Emit no other action kind — a draft containing anything else is rejected whole.',
    ].join('\n');
  }

  private userPrompt(event: EventRow, dto: CreateOrganizerAIDraftDto) {
    return JSON.stringify({
      event: { id: event.id, name: event.name ?? null },
      tournamentId: dto.tournamentId ?? null,
      organizerPrompt: dto.prompt,
    });
  }

  /**
   * The drafts as the API answers them: each row's fields, and its actions by name beside the
   * raw ones (call U). One batched read per kind of id for all the drafts, not one per draft.
   * A draft that assigns a referee to a team Pool or bout also carries `uncheckedFighters`
   * (`draftsOfTeamFighters`, one read for all the drafts): the screen shows the rule-8 notice. A
   * draft that generates a team Tournament's Pools or bracket carries `teamsBreakingRules`
   * (`draftsBreakingTeamRules`, on the Tournament rows the names already read; Call 25), while it
   * may still be applied: a closed draft (`closedReason`: applied, rejected, or an Apply that
   * stopped) is not judged, and its rosters are not read. The two flags are independent of each
   * other: they are asked together.
   */
  private async draftViews(eventId: string, rows: DraftRow[]) {
    const readable = await readableDraftActions(
      this.supabase.service,
      eventId,
      rows.map((row) => row.proposed_actions_json),
      rows.map((row) => row.source),
    );
    const open = rows.filter((row) => closedReason(row) === null);
    const [unchecked, breaking] = await Promise.all([
      draftsOfTeamFighters(this.supabase.service, eventId, rows),
      draftsBreakingTeamRules(this.supabase.service, open, readable.tournaments),
    ]);
    return rows.map((row, index) => ({
      ...this.mapDraft(row, unchecked, breaking),
      readable: readable.actions[index]!,
    }));
  }

  private async draftView(eventId: string, row: DraftRow) {
    return (await this.draftViews(eventId, [row]))[0]!;
  }

  /**
   * `unchecked` holds the drafts that assign a referee to a team Pool or bout. Those carry
   * `uncheckedFighters`, the flag the referee board uses: the screen shows the rule-8 notice.
   * `breaking` holds the drafts of a team Tournament's Pools or bracket, with their
   * `teamsBreakingRules` (null: not checked).
   */
  private mapDraft(
    row: DraftRow,
    unchecked: ReadonlySet<string>,
    breaking: ReadonlyMap<string, string[] | null>,
  ) {
    const teamsBreakingRules = breaking.get(String(row['id']));
    return {
      ...(unchecked.has(String(row['id'])) ? { uncheckedFighters: true as const } : {}),
      ...(teamsBreakingRules === undefined ? {} : { teamsBreakingRules }),
      id: row['id'],
      eventId: row['event_id'],
      tournamentId: row['tournament_id'] ?? null,
      draftType: row['draft_type'],
      prompt: row['prompt'],
      summary: row['summary'] ?? null,
      proposedActions: row['proposed_actions_json'] ?? [],
      validationState: row['validation_state'] ?? { ok: false, warnings: [] },
      status: row['status'],
      applyStarted: applyStarted(row),
      error: row['error'] ?? null,
      createdAt: row['created_at'],
      updatedAt: row['updated_at'],
    };
  }

  private async audit(
    actorUserId: string,
    eventId: string,
    action: string,
    draftId: unknown,
    payload: Record<string, unknown>,
  ) {
    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action,
      entityType: 'organizer_ai_assistant_draft',
      entityId: String(draftId),
      payload,
    });
  }

  private nonEmpty(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0;
  }

  private optionalBoolean(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
  }
}
