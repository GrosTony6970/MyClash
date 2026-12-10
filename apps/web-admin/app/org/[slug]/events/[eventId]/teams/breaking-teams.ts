import { teamOutStatusOf } from '@myclash/types/team-out';
import { breakingVerdictOf, teamRulesOf } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';

type JudgedTeam = Pick<TeamWire, 'name' | 'composition' | 'outStatus'>;

/**
 * The names of the teams that break a team rule or miss data, in list order (slice 7a, Calls 22
 * and 23). The one filter on the web: `teamRulesLineOf` calls it. Which verdict counts has its own
 * owner, `breakingVerdictOf`: an accepted, open or met team, and a team with no composition (no
 * rule), are left out. An out team is left out too (ruling 1347), as the readiness row and the
 * drafts' line leave it out: Generate does not draw it. The status is read through
 * `teamOutStatusOf`, so a team with no `outStatus` reads as in.
 */
export function breakingTeamNames(teams: readonly JudgedTeam[]): string[] {
  return teams
    .filter(
      (team) =>
        teamOutStatusOf(team.outStatus) === null && breakingVerdictOf(team.composition) !== null,
    )
    .map((team) => team.name);
}

/** What a screen knows of a Tournament's team list: read, failed, or still out. */
export interface TeamListRead {
  loaded: boolean;
  loadFailure: unknown;
  teams: readonly JudgedTeam[];
}

/** The list before any read: what a line asks when it does not need the teams. */
export const TEAM_LIST_UNREAD: TeamListRead = { loaded: false, loadFailure: null, teams: [] };

/** What a team-rules line says: nothing, "not checked", or the names of the teams. */
export type TeamRulesLine = 'notChecked' | string[] | null;

/**
 * Whether the line needs the team list: only rules that can be read and hold one rule at least.
 * With no rule, or rules that cannot be read, the line is said without a team read (Call 17).
 */
export function teamRulesLineNeedsTeams(rules: unknown): boolean {
  return (teamRulesOf(rules)?.length ?? 0) > 0;
}

/**
 * The one decision of a team-rules line (slice 7a, Calls 10, 17, 22, 23): the Generate banner of
 * the Pools and bracket pages (`TeamRulesNotice`) and the settings line after a save
 * (`TeamsNowBreaking`) both say what this answers, each in its own sentence.
 *
 * - `rules` is the Tournament's stored `team_rules`. No rule (`[]`) says nothing, whatever the
 *   list says (Call 17: a Tournament with no rule looks as today).
 * - Rules that cannot be read (Call 10), or a team list whose read failed, are "not checked":
 *   never silence.
 * - While the list is out it says nothing. Read, it names the teams `breakingTeamNames` gives;
 *   none → nothing.
 */
export function teamRulesLineOf(rules: unknown, list: TeamListRead): TeamRulesLine {
  if (teamRulesOf(rules) === null) return 'notChecked';
  if (!teamRulesLineNeedsTeams(rules)) return null;
  if (list.loadFailure !== null) return 'notChecked';
  if (!list.loaded) return null;
  const names = breakingTeamNames(list.teams);
  return names.length > 0 ? names : null;
}
