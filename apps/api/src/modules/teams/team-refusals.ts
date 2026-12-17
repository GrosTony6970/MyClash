import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TeamRuleFinding } from '@myclash/types/team-rules';
import { databaseFailed } from '../../common/database-failed';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';
import { personName } from '../referees/referee-match-assignments';

/**
 * The refusals of a team write, as the 409 a screen can name. Each carries a stable `reason` a
 * client translates (EN and FR) and an English `message` for a log, in the shape of the
 * Registrations' `tournament_full` and of `entrantKindRefusal`: the error filter puts the body in
 * `details`, with `code: CONFLICT` at the top.
 */

/** 0281's unique index on `(tournament_id, lower(name))`. PostgREST names it only in the text. */
const NAME_KEY = 'teams_tournament_name_key';
/** 0281's unique index on `(tournament_id, slug)`. */
const SLUG_KEY = 'teams_tournament_slug_key';
const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

type DbError = { code?: string | null; message?: string | null } | null | undefined;

/** The insert lost its slug to a team saved at the same moment. */
export function isSlugTaken(error: NonNullable<DbError>): boolean {
  return error.code === UNIQUE_VIOLATION && Boolean(error.message?.includes(SLUG_KEY));
}

/** The Tournament holds `max_participants` teams still in already (ruling 1366). */
export function tournamentFull(teamCount: number, maxParticipants: number): ConflictException {
  return new ConflictException({
    reason: 'tournament_full',
    message: 'This Tournament has its maximum number of teams.',
    teamCount,
    maxParticipants,
  });
}

/** A bout naming the team has started, so its size is fixed. */
export function teamSizeLocked(): ConflictException {
  return new ConflictException({
    reason: 'team_size_locked',
    message: 'A bout of this team has started, so its size cannot change.',
  });
}

/** A Match or a bracket slot names the team, so it cannot be deleted. */
export function teamInBouts(): ConflictException {
  return new ConflictException({
    reason: 'team_in_bouts',
    message:
      'A bout or the bracket names this team. Remove the team from its Pool and the bracket first.',
  });
}

/**
 * What a refused insert or save of a team answers: the name taken in the Tournament (409
 * `team_name_taken`), the Tournament of the other kind (409, `entrantKindRefusal`), else what
 * `databaseFailed` answers.
 */
export function teamWriteRefusal(error: NonNullable<DbError>): Error {
  if (error.code === UNIQUE_VIOLATION && error.message?.includes(NAME_KEY)) {
    return new ConflictException({
      reason: 'team_name_taken',
      message: 'Another team of this Tournament has this name.',
    });
  }
  return entrantKindRefusal(error) ?? databaseFailed('the write of teams', error);
}

/**
 * What a refused delete answers. The keys of `matches` and `match_forfeits` that name a team are
 * checked at commit (0282), so a bout written after the pre-check refuses the delete with 23503:
 * the same 409 as the pre-check.
 */
export function teamDeleteRefusal(error: NonNullable<DbError>): Error {
  return error.code === FOREIGN_KEY_VIOLATION
    ? teamInBouts()
    : databaseFailed('the write of teams', error);
}

// ── The members write (0291 `replace_team_members`, slice 1c-2a call 4) ─────────

/** A bout of the team is running or paused, so its members do not change now (call 5). */
export function teamBoutRunningRefusal(): ConflictException {
  return new ConflictException({
    reason: 'team_bout_running',
    message: 'A bout of this team is running, so its members cannot change now.',
  });
}

/**
 * The roster breaks a team rule that is not accepted (slice 7a, rulings 1219, 1220). `findings` are
 * the rules it breaks, each with `acceptable`: the screen offers "Save and accept" for those only.
 */
export function teamCompositionRefusal(findings: readonly TeamRuleFinding[]): ConflictException {
  return new ConflictException({
    reason: 'team_composition',
    message: 'This team breaks a team rule of its Tournament.',
    findings,
  });
}

// ── A team out (slice 8, Call 84): nothing is written before the last refusal ──

/** A Match of the team is running or paused, so it cannot go out now (ruling 1344). */
export function teamWithdrawBoutRunning(): ConflictException {
  return new ConflictException({
    reason: 'team_withdraw_bout_running',
    message: 'A Match of this team is running: end it or forfeit it first.',
  });
}

/**
 * The team's status is not the one the screen read, or is already the one asked: another
 * organiser changed it (Race 1). The screen reads the list again.
 */
export function teamStatusChanged(): ConflictException {
  return new ConflictException({
    reason: 'team_status_changed',
    message: 'This team changed since it was read: read the list again.',
  });
}

/** Withdrawn to Disqualified, or back, in one press (Call 85): bring the team back first. */
export function teamOutSwitch(): ConflictException {
  return new ConflictException({
    reason: 'team_out_switch',
    message: 'Bring this team back first, then take it out with the other word.',
  });
}

/**
 * Bring back while the teams still in fill `max_participants` (ruling 1366): the team takes a place
 * again, as a Fighter's undo does.
 */
export function teamBackFull(teamCount: number, maxParticipants: number): ConflictException {
  return new ConflictException({
    reason: 'team_back_full',
    message: 'This Tournament has its maximum number of teams: this team cannot come back now.',
    teamCount,
    maxParticipants,
  });
}

// ── "Accept as it is" (slice 7a T7): the kind refused is named, nothing is written ──

/** The team meets this rule now, or the Tournament holds no rule of this kind, or none at all. */
export function teamRuleHolds(kind: string): ConflictException {
  return new ConflictException({
    reason: 'team_rule_holds',
    message: 'This team breaks no team rule of this kind: there is nothing to accept.',
    kind,
  });
}

/** A `size` finding before a bout of the team started: the size changes in its dialog (Call 36). */
export function teamRuleNotAcceptable(kind: string): ConflictException {
  return new ConflictException({
    reason: 'team_rule_not_acceptable',
    message: 'This team has not fought yet: change its size in its dialog.',
    kind,
  });
}

// ── "Refresh ratings" (slice 7a T8, Call 7) ──────────────────────────────────────

/** The Tournament holds no rating rule, or no weapon: there is no rating to read. */
export function teamRuleNoRating(): ConflictException {
  return new ConflictException({
    reason: 'team_rule_no_rating',
    message: 'This Tournament has no rating rule or no weapon: there is no rating to read.',
  });
}

/** A Pool or the bracket holds a team: the ratings taken stay as they were (ruling 1223). */
export function ratingsFrozenByDraw(): ConflictException {
  return new ConflictException({
    reason: 'ratings_frozen_by_draw',
    message: 'The Pools or the bracket are drawn: the ratings stay as they were.',
  });
}

/** No HEMA Ratings snapshot on this stack yet: nothing can be read, nothing is written (Call 42). */
export function hemaRatingsNotSynced(): ConflictException {
  return new ConflictException({
    reason: 'hema_ratings_not_synced',
    message: 'HEMA Ratings has not been read on this server yet: refresh the ratings after a sync.',
  });
}

/**
 * "Refresh ratings" on a Tournament deleted meanwhile (a screen left open): a 404 whose `code` a
 * screen words, and a message with no id in it.
 */
export function tournamentGone(): NotFoundException {
  return new NotFoundException({
    code: 'tournament_not_found',
    message: 'This Tournament no longer exists.',
  });
}

/** The stored list cannot be read (Call 10): no finding can be accepted. */
export function teamRulesUnreadable(): ConflictException {
  return new ConflictException({
    reason: 'team_rules_unreadable',
    message: 'The stored team rules cannot be read. Save new ones to replace them.',
  });
}

/**
 * 0291's refusals, each raised as `check_violation` with the reason first in the message and its
 * names in `details` (a JSON object). `team_not_found:` is not here: it is a 404.
 */
const MEMBER_REFUSALS = {
  team_member_gone: 'A Person you named was deleted: reload the team.',
  team_member_of_event: 'A Person you named is not a Person of this Event.',
  team_seat_above_size: 'A named seat is above the size: empty it first.',
  team_members_cap: 'A team has at most 10 seats and reserves together.',
  team_member_elsewhere: 'A Person you named is on another team of this Tournament.',
} as const;
type MemberReason = keyof typeof MEMBER_REFUSALS;

/** 0281's unique index: one live team per Person in a Tournament. */
const ONE_TEAM_PER_PERSON = 'team_slots_one_team_per_person';
/** 0281's key from a row to its Person (the default name of the inline key), checked at commit. */
const PERSON_KEY = 'team_slots_person_id_fkey';
const CHECK_VIOLATION = '23514';
const TEAM_NOT_FOUND = 'team_not_found:';

/**
 * A row of `team_slots` and its Person disagree at commit (23503 on the deferred key): a Person
 * deleted under a members write, or a members write naming a Person under their delete. PostgREST
 * names the key only in the text.
 */
export function isTeamPersonKeyViolation(error: NonNullable<DbError>): boolean {
  return error.code === FOREIGN_KEY_VIOLATION && Boolean(error.message?.includes(PERSON_KEY));
}

/** The names a refusal carries, for a client to word in its language. */
type Params = Record<string, string | number>;

function memberRefusal(reason: MemberReason, params: Params): ConflictException {
  return new ConflictException({ reason, message: MEMBER_REFUSALS[reason], params });
}

/**
 * The save the database refused: which team, of which Tournament, naming which Persons. A Team
 * draw names no team (null): its teams were rolled back with the refusal.
 */
export interface MembersSave {
  db: SupabaseClient;
  tournamentId: string;
  teamId: string | null;
  personIds: readonly string[];
}

const logger = new Logger('TeamRefusals');

/**
 * What a refused members write answers: a 409 with its `reason` and `params` (the seat, the
 * Person's name, the other team's name), never a sentence in English with the names in it.
 *
 * - The function's own refusals, by their prefix; the names come from its `details`.
 * - Two saves of two teams that name the same Person at once both pass the function's check: the
 *   unique index refuses the second (23505). One read finds the clash, for the names; when it finds
 *   none (the other team changed since), the refusal names nobody.
 * - A Person deleted after the checks fails the deferred key at commit (23503).
 * - The team deleted during the save: 404, as a read of it would answer.
 *
 * A Person's name is read only within the Event of the Tournament of the URL:
 * `team_member_of_event` names nobody, so a Person of another Event is never named.
 */
export async function teamMembersRefusal(
  save: MembersSave,
  error: NonNullable<DbError> & { details?: string | null },
): Promise<Error> {
  if (error.code === CHECK_VIOLATION && error.message?.startsWith(TEAM_NOT_FOUND)) {
    return new NotFoundException(`Team ${save.teamId} not found`);
  }
  if (isTeamPersonKeyViolation(error)) {
    return memberRefusal('team_member_gone', {});
  }
  if (error.code === UNIQUE_VIOLATION && error.message?.includes(ONE_TEAM_PER_PERSON)) {
    return memberRefusal('team_member_elsewhere', await clashOf(save));
  }
  const reason = reasonOf(error);
  if (!reason) return databaseFailed('the call of replace_team_members', error);
  return memberRefusal(reason, await paramsOf(save, reason, detailOf(error.details)));
}

function reasonOf(error: NonNullable<DbError>): MemberReason | null {
  if (error.code !== CHECK_VIOLATION) return null;
  const reasons = Object.keys(MEMBER_REFUSALS) as MemberReason[];
  return reasons.find((reason) => error.message?.startsWith(`${reason}:`)) ?? null;
}

/** The function's `detail`: a JSON object; anything else names nothing. */
function detailOf(details: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(details ?? '');
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function paramsOf(
  save: MembersSave,
  reason: MemberReason,
  detail: Record<string, unknown>,
): Promise<Params> {
  const params: Params = {};
  const copy = (from: string, to = from) => {
    const value = detail[from];
    if (typeof value === 'number' || typeof value === 'string') params[to] = value;
  };
  if (reason === 'team_members_cap') {
    copy('size');
    copy('reserves');
  }
  if (reason === 'team_seat_above_size') {
    copy('position', 'seat');
    copy('size');
  }
  if (reason === 'team_member_elsewhere') copy('teamName');
  // A Person deleted, or of another Event, is named by nobody.
  if (reason === 'team_seat_above_size' || reason === 'team_member_elsewhere') {
    Object.assign(params, await nameOf(save, detail['personId']));
  }
  return params;
}

/** The clash under the race: a live row of another team of the Tournament naming a Person sent. */
async function clashOf(save: MembersSave): Promise<Params> {
  if (save.personIds.length === 0) return {};
  const slots = save.db
    .from('team_slots')
    .select('person_id, teams(name)')
    .eq('tournament_id', save.tournamentId)
    .in('person_id', [...save.personIds]);
  const { data, error } = await (save.teamId === null ? slots : slots.neq('team_id', save.teamId))
    .is('retired_at', null)
    .limit(1);
  if (error) {
    logger.warn(`team clash read failed, the refusal names nobody: ${error.message}`);
    return {};
  }
  type TeamName = { name: string };
  const row = (data ?? [])[0] as
    { person_id: string; teams: TeamName | TeamName[] | null } | undefined;
  if (!row) return {};
  const params: Params = await nameOf(save, row.person_id);
  // A to-one embed: PostgREST nests an object; the client's types say an array. Both are read.
  const team = Array.isArray(row.teams) ? row.teams[0] : row.teams;
  if (team) params['teamName'] = team.name;
  return params;
}

/** `{ personName }` for a Person of the Tournament's Event; nothing for anyone else. */
async function nameOf(save: MembersSave, personId: unknown): Promise<Params> {
  if (typeof personId !== 'string') return {};
  const tournament = await save.db
    .from('tournaments')
    .select('event_id')
    .eq('id', save.tournamentId)
    .maybeSingle();
  const eventId = (tournament.data as { event_id?: string } | null)?.event_id;
  if (tournament.error || !eventId) {
    logger.warn(`tournament read failed, the refusal names nobody: ${tournament.error?.message}`);
    return {};
  }
  const person = await save.db
    .from('persons')
    .select('given_name, family_name')
    .eq('id', personId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (person.error) {
    logger.warn(`person read failed, the refusal names nobody: ${person.error.message}`);
    return {};
  }
  const name = person.data ? personName(person.data as PersonName) : '';
  return name ? { personName: name } : {};
}

interface PersonName {
  given_name: string | null;
  family_name: string | null;
}
