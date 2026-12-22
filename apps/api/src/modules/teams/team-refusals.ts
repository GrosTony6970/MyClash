import { ConflictException, NotFoundException } from '@nestjs/common';
import type { TeamRuleFinding } from '@myclash/types/team-rules';
import { databaseFailed } from '../../common/database-failed';
import { entrantKindRefusal } from '../../common/entrant-kind-refusal';

/**
 * The refusals of a team write, as the 409 a screen can name. Each carries a stable `reason` a
 * client translates (EN and FR) and an English `message` for a log, in the shape of the
 * Registrations' `tournament_full` and of `entrantKindRefusal`: the error filter puts the body in
 * `details`, with `code: CONFLICT` at the top. The roster write's are in `team-member-refusals.ts`.
 */

/** 0281's unique index on `(tournament_id, lower(name))`. PostgREST names it only in the text. */
const NAME_KEY = 'teams_tournament_name_key';
/** 0281's unique index on `(tournament_id, slug)`. */
const SLUG_KEY = 'teams_tournament_slug_key';
export const UNIQUE_VIOLATION = '23505';
export const FOREIGN_KEY_VIOLATION = '23503';

export type DbError = { code?: string | null; message?: string | null } | null | undefined;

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

/** Another team of the Tournament has the name. */
export function teamNameTaken(): ConflictException {
  return new ConflictException({
    reason: 'team_name_taken',
    message: 'Another team of this Tournament has this name.',
  });
}

/** The save was refused by the key on a team's name. */
export const isNameTaken = (error: NonNullable<DbError>): boolean =>
  error.code === UNIQUE_VIOLATION && Boolean(error.message?.includes(NAME_KEY));

/**
 * What a refused insert or save of a team answers: the name taken in the Tournament (409
 * `team_name_taken`), the Tournament of the other kind (409, `entrantKindRefusal`), else what
 * `databaseFailed` answers.
 */
export function teamWriteRefusal(error: NonNullable<DbError>): Error {
  if (isNameTaken(error)) return teamNameTaken();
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

/** The finding is not the one the organiser was shown: other numbers, or another person (ruling 1080). */
export function teamFindingChanged(kind: string): ConflictException {
  return new ConflictException({
    reason: 'team_finding_changed',
    message: 'This rule no longer says what was shown: read the team again.',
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
 * A team door on a Tournament deleted meanwhile (a screen left open): a 404 whose `code` a screen
 * words, and a message with no id in it.
 */
export function tournamentGone(): NotFoundException {
  return new NotFoundException({
    code: 'tournament_not_found',
    message: 'This Tournament no longer exists.',
  });
}

/** The team is not one of the Tournament of the URL, or no more: a 404 that names no id. */
export function teamGone(): NotFoundException {
  return new NotFoundException({
    code: 'team_not_found',
    message: 'This team no longer exists.',
  });
}

/** The stored list cannot be read (Call 10): no finding can be accepted. */
export function teamRulesUnreadable(): ConflictException {
  return new ConflictException({
    reason: 'team_rules_unreadable',
    message: 'The stored team rules cannot be read. Save new ones to replace them.',
  });
}
