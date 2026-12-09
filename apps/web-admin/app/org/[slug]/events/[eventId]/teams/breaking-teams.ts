import { breakingVerdictOf } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';

/**
 * The names of the teams that break a team rule or miss data, in list order (slice 7a, Calls 22
 * and 23). The one filter on the web: the settings' "now break" line and the Generate notice call
 * it. Which verdict counts has its own owner, `breakingVerdictOf`: an accepted, open or met team,
 * and a team with no composition (no rule), are left out.
 */
export function breakingTeamNames(
  teams: readonly Pick<TeamWire, 'name' | 'composition'>[],
): string[] {
  return teams
    .filter((team) => breakingVerdictOf(team.composition) !== null)
    .map((team) => team.name);
}
