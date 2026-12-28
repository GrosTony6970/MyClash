/**
 * What the teams somebody fought for give to their recap: the places, the best win and the teammates. A team's bout
 * is read by the rules of a Fighter's own (`cards-fighter.ts`), and only a bout this member fought counts
 * (`boutsFoughtBy`, through `readTeams`). There is no best number and nobody met: those are the team's.
 *
 * The other team is not named (ruling 1902).
 */
import type { RecapCard } from '@myclash/types/recap';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { type RosterMember, type TeamRoster, teamRostersOf } from '../teams/team-roster-read';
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

/** `herName` is for a team she has left: its roster no longer names her. */
export async function readTeamPart(
  deps: FighterDeps,
  personId: string,
  herName: string,
): Promise<FighterPart> {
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
    readTeammates(deps, teams, { personId, name: herName }),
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
  her: Pick<RosterMember, 'personId' | 'name'>,
): Promise<RecapCard | undefined> {
  const [team] = [...teams].sort(
    (one, other) => Number(other.seated) - Number(one.seated) || lastOf(other) - lastOf(one),
  );
  if (!team) return undefined;
  const rosters = await orLeftOut('the teammates of a recap', () =>
    teamRostersOf(db, { teamIds: [team.entry.id] }),
  );
  return rosters?.[0] && teammatesOf(rosters[0], her);
}

/**
 * The people in the team now, in the roster's order: the Slots by number, then the Reserves, who fight every team
 * Match too (ruling 1106). She is always one of them, last when she has left: so whoever fought for a team has a card.
 */
function teammatesOf(
  { name: team, members }: TeamRoster,
  her: Pick<RosterMember, 'personId' | 'name'>,
): RecapCard {
  const isIn = members.some(({ personId }) => personId === her.personId);
  const names = [...members, ...(isIn ? [] : [her])].map(({ name }) => name);
  return { kind: 'teammates', team, names };
}
