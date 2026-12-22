import { ConflictException, HttpException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TeamRuleFinding } from '@myclash/types/team-rules';
import { entrantKindMismatch } from '../../common/entrant-kind-refusal';
import { refusalCodeOf } from '../../common/refusal-code';
import { teamMembersRefusal } from './team-member-refusals';
import { isNameTaken, isSlugTaken, teamNameTaken, type DbError } from './team-refusals';

/**
 * The refusals of a save of several teams (`TeamRostersService`). Each has a `code`, and `params` holds
 * the names it is about: `team`, the team of the list, by its stored name, as nothing is written (a new
 * team by the one sent); `name`, the name it asked for and that is taken; `personName`; `teamName`,
 * another team, by its stored name too. The message names nobody and no finding: a draft keeps the message of a refused apply, in its row and in
 * the audit log, where an erasure does not look (ruling 1080.8).
 */
const LIST_REFUSALS = {
  team_not_found: 'A team of the list no longer exists.',
  team_twice: 'A team is in the list twice.',
  team_person_twice: 'A person has two places in the list.',
  team_seat_twice: 'A seat is given to two people.',
  team_captain_not_member: 'The Captain is not one of the members.',
  team_accept_nobody: 'A new team with nobody on it has no rule to accept.',
  teams_full: 'The new teams do not fit under the maximum of this Tournament.',
  teams_save_busy: 'Another save was on its way, so nothing was written: ask again.',
} as const;

type Params = Record<string, string | number>;

export const listRefusal = (code: keyof typeof LIST_REFUSALS, params: Params = {}) =>
  new ConflictException({ code, message: LIST_REFUSALS[code], params });

/** A team of the list that breaks a Team rule nobody accepted, and the rules it breaks. */
export interface BrokenTeam {
  /** Its place in the list, from 0: a new team may take the name another one leaves. */
  at: number;
  team: string;
  findings: readonly TeamRuleFinding[];
}

/** The teams that break a Team rule nobody accepted, each with the rules it breaks. */
export function teamsCompositionRefusal(teams: readonly BrokenTeam[]): ConflictException {
  return new ConflictException({
    code: 'team_composition',
    message: 'A team breaks a team rule of its Tournament.',
    teams,
  });
}

/**
 * `error` with a `code`, its `reason` when it has none (the other team doors carry only that), and the
 * team of the list it is about in `params`, with `more`. Anything but a refusal of ours passes as it is.
 */
export function coded(error: unknown, team?: string, more: Params = {}): unknown {
  if (!(error instanceof HttpException)) return error;
  const body = error.getResponse();
  if (typeof body !== 'object') return error;
  const { params } = body as { params?: Params };
  return new HttpException(
    {
      ...body,
      code: refusalCodeOf(error) ?? undefined,
      ...(team === undefined ? {} : { params: { ...params, ...more, team } }),
    },
    error.getStatus(),
  );
}

/** What a refused save names: the Tournament, everybody in the list, and its stored teams. */
export interface ListSave {
  db: SupabaseClient;
  tournamentId: string;
  personIds: readonly string[];
  /** The stored teams of the list, by id: the name each has now. */
  teams: ReadonlyMap<string, string>;
  /** Those of them whose roster the list saves: no other one is left out of the look for a clash. */
  rosterIds: readonly string[];
}

const CHECK_VIOLATION = '23514';
const DEADLOCK = '40P01';

/** The detail of a refusal of the function: a JSON object; anything else names nothing. */
function detailOf(details: string | null | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(details ?? '');
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * What a refused `save_teams` (0346) answers, nothing being written. Two saves that wait on each other
 * (40P01), and a slug lost twice, are "ask again". The function's own refusals are named by their prefix;
 * a name taken is the create's; every other one is the roster write's. In `team_member_elsewhere` the
 * detail's team is the OTHER one, by the name this call gave it and took back.
 */
export async function teamsSaveRefusal(
  save: ListSave,
  error: NonNullable<DbError> & { details?: string | null },
): Promise<unknown> {
  if (error.code === DEADLOCK || isSlugTaken(error)) return listRefusal('teams_save_busy');
  const startsWith = (prefix: string) =>
    error.code === CHECK_VIOLATION && Boolean(error.message?.startsWith(`${prefix}:`));
  const detail = detailOf(error.details);
  const team = save.teams.get(String(detail['teamId']));
  if (startsWith('teams_not_team')) return coded(entrantKindMismatch());
  if (startsWith('team_not_found')) return coded(listRefusal('team_not_found'), team);
  if (startsWith('teams_full')) {
    const { inCount, new: added, cap } = detail as Record<string, number>;
    return listRefusal('teams_full', { inCount, added, cap } as Params);
  }
  if (isNameTaken(error)) return coded(teamNameTaken());
  const rosters = { ...save, teamId: null, listed: save.rosterIds };
  if (startsWith('team_member_elsewhere')) {
    const details = JSON.stringify({ ...detail, teamName: team ?? detail['teamName'] });
    return coded(await teamMembersRefusal(rosters, { ...error, details }));
  }
  return coded(await teamMembersRefusal(rosters, error), team);
}
