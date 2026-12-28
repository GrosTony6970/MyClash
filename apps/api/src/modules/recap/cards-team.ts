/**
 * What the teams somebody fought for give to their recap: the places, the best win and the teammates. A team's bout
 * is read by the rules of a Fighter's own (`cards-fighter.ts`), and only a bout this member fought counts
 * (`boutsFoughtBy`, through `readTeams`). There is no best number and nobody met: those are the team's.
 *
 * The other team is not named (ruling 1902).
 */
import type { RecapCard } from '@myclash/types/recap';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { type TeamRoster, teamRostersOf } from '../teams/team-roster-read';
import { type Entrant, type HerBout, herBoutsOf, winsOf } from './cards-fighter';
import { type FighterDeps, type FighterPart, placesOf, readWithLine } from './fighter-part';
import { HER_BOUT_SELECT, type HerBoutRow } from './fighter-reads';
import { orLeftOut } from './left-out';
import { bestWinOf } from './pick-cards';
import { idsOf, readTeams } from './recap-reads';

interface HerTeam {
  entry: Entrant;
  /** She is in it now. */
  seated: boolean;
  bouts: HerBout[];
}

export async function readTeamPart(deps: FighterDeps, personId: string): Promise<FighterPart> {
  const teams = (await readTeams<HerBoutRow>(deps.db, [personId], HER_BOUT_SELECT))
    .flatMap(({ team, seated, bouts }): HerTeam[] => {
      const { id, name, out_status: status, tournaments } = team;
      if (!tournaments || !isPublicTournamentEmbed(tournaments)) return [];
      const entry = { id, status, tournaments, team: name };
      // Team by team: somebody who changed teams can have fought one against the other.
      return [{ entry, seated, bouts: herBoutsOf([entry], bouts) }];
    })
    .filter(({ bouts }) => bouts.length > 0);
  const entries = teams.map(({ entry }) => entry);
  const bouts = teams.flatMap((team) => team.bouts);
  const win = bestWinOf(winsOf(bouts));
  const [places, bestWin, teammates] = await Promise.all([
    placesOf(deps.placements, entries, bouts),
    win && readWithLine(deps, win),
    readTeammates(deps, teams),
  ]);
  return {
    bouts: bouts.length,
    weapons: idsOf(entries.map(({ tournaments }) => tournaments.weapon)),
    places,
    bestWin,
    cards: { teammates },
  };
}

const lastOf = ({ bouts }: HerTeam) => Date.parse(bouts.at(-1)?.at ?? '') || 0;

/** The card names one team: one she is in now before one she left, then the one she fought for last. */
async function readTeammates(
  { db }: FighterDeps,
  teams: readonly HerTeam[],
): Promise<RecapCard | undefined> {
  const [team] = [...teams].sort(
    (one, other) => Number(other.seated) - Number(one.seated) || lastOf(other) - lastOf(one),
  );
  if (!team) return undefined;
  const rosters = await orLeftOut('the teammates of a recap', () =>
    teamRostersOf(db, { teamIds: [team.entry.id] }),
  );
  return rosters?.[0] && teammatesOf(rosters[0]);
}

/** The people who hold a number in the team now, by number. An empty Slot and a Reserve are not among them. */
export const holdersOf = ({ members }: TeamRoster) =>
  members.filter(({ position }) => position !== null);

function teammatesOf(roster: TeamRoster): RecapCard | undefined {
  const names = holdersOf(roster).map(({ name }) => name);
  return names.length > 0 ? { kind: 'teammates', team: roster.name, names } : undefined;
}
