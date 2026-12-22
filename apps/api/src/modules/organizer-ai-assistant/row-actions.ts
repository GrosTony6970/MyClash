/**
 * row-actions.ts — the frame of Claude's draft kinds that write rows of the Event: its pistes and
 * venues (slice S4; rulings 1049, 1050, 1057), its Tournaments (slice S5; rulings 1058, 1059.3) and
 * its people and their Registrations (slice S6; ruling 1061), a Tournament's later pool rounds
 * (slice S7; ruling 1062), its referees (slice S8; ruling 1063), and the teams of a team Tournament (slice
 * S9; ruling 1080): their list, a draw, their ratings read again,
 * and the delete, the way out and the way back of one. Most name the row they change; `create_lices` and `add_people` hold a list of new
 * ones, `register` a list of people to enter, `unregister` one of people to take out and `save_teams` one
 * of teams.
 * Each draft holds one action (`ONE_EVENT_ACTION`), of one kind and its own draft type, so a draft
 * never supersedes another kind's. The Event's own kinds
 * (`event-actions.ts`, slice S3) change the Event itself and stay apart.
 *
 * Every check of these kinds lives in its kind's entry of `ROW_KINDS`, one file per kind family
 * (`lice-actions.ts`, `lice-delete-action.ts`, `venue-link-action.ts`, the Tournament kinds,
 * `people-add-action.ts`, `registrations-add-action.ts`, `registrations-remove-action.ts`,
 * `pool-round-prepare-action.ts`, `pool-round-draw-action.ts`, `referee-roster-action.ts`, `pool-crew-action.ts`,
 * `auto-assign-action.ts`, `referee-lock-action.ts`, `teams-save-action.ts`, `team-delete-action.ts`,
 * `team-draw-action.ts`, `team-out-action.ts`, `team-ratings-action.ts`). The draft engine asks `faults` at the save and at an edit of the draft's actions (the PATCH; a people draft has
 * none, `assertActionsEditable`); it asks `misfit` before Apply's claim and again after it, just before
 * Apply's write. The MCP tools build their actions and ask their refusals of the same files. A kind with
 * no entry is no row action yet: the draft check refuses it as unsupported.
 *
 * Before the claim, an action that no longer fits the Event refuses and the draft stays open: 409
 * `event_changed` when the Event is not as shown, else the kind's own 409 code, which the page
 * words. After the claim, at the write, any misfit is `event_changed` in Apply's words: the draft
 * is closed failed, and nothing was written, because its one action is the one refused. An
 * owner's 404 at the write is the same refusal (`applyRowAction`). `add_people` misfits only when
 * the Event is gone. Whoever it, `register` or `unregister` cannot write is named in its report, and
 * the rest are written.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BoutWritesService } from '../bout-writes/bout-writes.service';
import type { EventsService } from '../events/events.service';
import type { LicesService } from '../lices/lices.service';
import type { PersonsService } from '../persons/persons.service';
import type { AssignmentBoardService } from '../referees/assignment-board.service';
import type { QualificationsService } from '../referees/qualifications.service';
import type { RefereeLockService } from '../referees/referee-lock.service';
import type { AssignmentsService } from '../registrations/assignments.service';
import type { RegistrationsService } from '../registrations/registrations.service';
import type { TeamCompositionService } from '../teams/team-composition.service';
import type { TeamDrawService } from '../teams/team-draw.service';
import type { TeamRostersService } from '../teams/team-rosters.service';
import type { TeamStatusService } from '../teams/team-status.service';
import type { TeamsService } from '../teams/teams.service';
import type { VenuesService } from '../venues/venues.service';
import { AUTO_ASSIGN_REFEREES } from './auto-assign-action';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import { CREATE_LICES, RENAME_LICE } from './lice-actions';
import { DELETE_LICE } from './lice-delete-action';
import { ADD_PEOPLE } from './people-add-action';
import { SET_POOL_CREW } from './pool-crew-action';
import { DRAW_POOL_ROUND } from './pool-round-draw-action';
import { PREPARE_POOL_ROUND } from './pool-round-prepare-action';
import { LOCK_REFEREE_PLAN, UNLOCK_REFEREE_PLAN } from './referee-lock-action';
import { UPDATE_REFEREES } from './referee-roster-action';
import { REGISTER } from './registrations-add-action';
import { UNREGISTER } from './registrations-remove-action';
import { DELETE_TEAM } from './team-delete-action';
import { DRAW_TEAMS } from './team-draw-action';
import { SET_TEAM_OUT } from './team-out-action';
import { REFRESH_TEAM_RATINGS } from './team-ratings-action';
import { SAVE_TEAMS } from './teams-save-action';
import { DELETE_TOURNAMENT } from './tournament-delete-action';
import { UPDATE_TOURNAMENT } from './tournament-settings-action';
import { SET_TOURNAMENT_STATUS } from './tournament-status-action';
import { LINK_VENUE } from './venue-link-action';

type Action = Record<string, unknown>;

type RowActionKind =
  | 'create_lices'
  | 'rename_lice'
  | 'delete_lice'
  | 'link_venue'
  | 'set_tournament_status'
  | 'update_tournament'
  | 'delete_tournament'
  | 'add_people'
  | 'register'
  | 'unregister'
  | 'prepare_pool_round'
  | 'draw_pool_round'
  | 'update_referees'
  | 'set_pool_crew'
  | 'auto_assign_referees'
  | 'lock_referee_plan'
  | 'unlock_referee_plan'
  | 'save_teams'
  | 'delete_team'
  | 'draw_teams'
  | 'set_team_out'
  | 'refresh_team_ratings';

/**
 * The owners a row action is checked against and applied through; each asks its own role bar, but
 * the persons', the two of the Registrations (`assignments` takes one out), the pool rounds'
 * (`boutWrites`), the referee board's, its lock's, the roles of `qualifications` and the teams': their bar is the draft's own,
 * org admin (`assertDraftAccess`). The Event's own service owns its Tournaments.
 */
export interface RowOwners {
  lices: LicesService;
  venues: VenuesService;
  events: EventsService;
  persons: PersonsService;
  registrations: RegistrationsService;
  assignments: AssignmentsService;
  boutWrites: BoutWritesService;
  /** The referee list: who is on it, their roles, their days. */
  qualifications: QualificationsService;
  /** The referee board: the one checker, the referees of a Pool, and auto-assign. */
  refereeBoard: AssignmentBoardService;
  /** The lock of the referees, which tells them. */
  refereeLock: RefereeLockService;
  /** The teams of a team Tournament: their list, and several of them saved at once. */
  teams: TeamsService;
  teamRosters: TeamRostersService;
  /** Their draw, whether one is out, and their ratings: each has a check beside its write. */
  teamDraw: TeamDrawService;
  teamStatus: TeamStatusService;
  teamComposition: TeamCompositionService;
}

/**
 * Why Apply would refuse an action on the Event as it is now: it is not as shown (`changed`), or a
 * refusal with its own code and words, which name no id.
 */
export type RowMisfit = { changed: true } | { conflict: { code: string; message: string } };

/** One kind of row action: its checks and its write. A kind may live in a file of its own. */
export interface RowKind {
  /** What the draft check refuses in the action, without a read: its shape and rules. */
  faults(action: Action): string[];
  /**
   * Why Apply would refuse the checked action on the Event as it is now; null: it may run. The
   * actor is who applies it: an owner's check-only save asks their role bar (`update_tournament`).
   */
  misfit(
    db: SupabaseClient,
    eventId: string,
    action: Action,
    owners: RowOwners,
    actorUserId: string,
  ): Promise<RowMisfit | null>;
  /** Apply's write of the checked action, through its owner. `db`: for what a list reads first. */
  apply(
    owners: RowOwners,
    eventId: string,
    actorUserId: string,
    action: Action,
    db: SupabaseClient,
  ): Promise<unknown>;
}

const ROW_KINDS: Partial<Record<RowActionKind, RowKind>> = {
  create_lices: CREATE_LICES,
  rename_lice: RENAME_LICE,
  delete_lice: DELETE_LICE,
  link_venue: LINK_VENUE,
  set_tournament_status: SET_TOURNAMENT_STATUS,
  update_tournament: UPDATE_TOURNAMENT,
  delete_tournament: DELETE_TOURNAMENT,
  add_people: ADD_PEOPLE,
  register: REGISTER,
  unregister: UNREGISTER,
  prepare_pool_round: PREPARE_POOL_ROUND,
  draw_pool_round: DRAW_POOL_ROUND,
  update_referees: UPDATE_REFEREES,
  set_pool_crew: SET_POOL_CREW,
  auto_assign_referees: AUTO_ASSIGN_REFEREES,
  lock_referee_plan: LOCK_REFEREE_PLAN,
  unlock_referee_plan: UNLOCK_REFEREE_PLAN,
  save_teams: SAVE_TEAMS,
  delete_team: DELETE_TEAM,
  draw_teams: DRAW_TEAMS,
  set_team_out: SET_TEAM_OUT,
  refresh_team_ratings: REFRESH_TEAM_RATINGS,
};

/** An own key only: a stored kind of `constructor` would find Object.prototype's. */
export const isRowActionKind = (kind: unknown): kind is RowActionKind =>
  Object.hasOwn(ROW_KINDS, String(kind));

/** The entry of a row action the caller has asked `isRowActionKind` of. */
const kindOf = (action: Action): RowKind => ROW_KINDS[action['kind'] as RowActionKind]!;

/** What the draft check refuses in a row action, without a read. */
export function rowActionFaults(action: Action): string[] {
  return kindOf(action).faults(action);
}

/**
 * A misfit as Apply's refusal. Before the claim: `event_changed` when not as shown, else the kind's
 * own conflict; the draft stays open. After it (`claimed`): one refusal for either.
 */
function refusalOf(misfit: RowMisfit, claimed: boolean): ConflictException {
  if (claimed) return eventChanged(EVENT_CHANGED_IN_APPLY);
  if ('changed' in misfit) return eventChanged(EVENT_CHANGED);
  return new ConflictException(misfit.conflict);
}

async function assertRowActionFits(
  db: SupabaseClient,
  owners: RowOwners,
  eventId: string,
  actorUserId: string,
  action: Action,
  claimed: boolean,
): Promise<void> {
  const misfit = await kindOf(action).misfit(db, eventId, action, owners, actorUserId);
  if (misfit) throw refusalOf(misfit, claimed);
}

/**
 * Before Apply's claim: a draft's row actions against the Event as it is now, so a stale draft
 * is refused and stays open. No read when the draft holds none.
 */
export async function assertRowDraftFits(
  db: SupabaseClient,
  owners: RowOwners,
  eventId: string,
  actorUserId: string,
  actions: readonly Action[],
): Promise<void> {
  for (const action of actions) {
    if (isRowActionKind(action['kind'])) {
      await assertRowActionFits(db, owners, eventId, actorUserId, action, false);
    }
  }
}

/**
 * Apply's write of one row action, after its claim, once it is checked against the Event again.
 * The race: the Event or the row deleted between that check and the owner's bar is the owner's
 * 404, which names it by its id ("Lice <id> not found"). It is "the Event changed" in Apply's
 * words instead, for every kind, and nothing was written: the owner refuses before it writes.
 */
export async function applyRowAction(
  db: SupabaseClient,
  owners: RowOwners,
  eventId: string,
  actorUserId: string,
  action: Action,
): Promise<unknown> {
  await assertRowActionFits(db, owners, eventId, actorUserId, action, true);
  try {
    return await kindOf(action).apply(owners, eventId, actorUserId, action, db);
  } catch (error) {
    if (error instanceof NotFoundException) throw eventChanged(EVENT_CHANGED_IN_APPLY);
    throw error;
  }
}
