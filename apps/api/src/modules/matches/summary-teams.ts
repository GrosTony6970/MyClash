import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BoutTeam,
  BoutTeamAnswer,
  DeclaredOrders,
  DeclaredOrdersAnswer,
} from '@myclash/types/lineups';
import { databaseReason, logReason } from '../../common/log-reason';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { matchWeaponsField, type MatchWeapons } from '@myclash/types/seat-weapons';
import {
  matchWeaponsByBout,
  weaponsBySide,
  type WeaponOfBout,
} from '../armoury/match-weapons-read';
import { declaredOrdersOf } from '../orders/orders-read';
import { teamRostersOf, type TeamRoster } from '../teams/team-roster-read';
import { asRow } from './bout-rules';

/**
 * One side of a bout, as the summary carries it. Null: the side is no team, or its team cannot be
 * sent (gone, or of another Tournament). 'unknown': the side is a team whose roster could not be
 * read, so a pad keeps the members it holds (as the TV payload's `OnPisteAnswer` does), where a null
 * would drop them on one failed read.
 */
export type SummaryTeam = BoutTeamAnswer;

/**
 * The teams of a bout, as its summary carries them on request (`matchSummaries`, `withTeams`): what
 * the pad needs to say who is on and who comes next.
 */
export interface SummaryTeams {
  redTeam: SummaryTeam;
  blueTeam: SummaryTeam;
  /** The declared pair (0301): null on a bout of no team or with no pair; 'unknown' unread. */
  orders: DeclaredOrdersAnswer;
  /**
   * The bout's own weapons (0325): only on a bout of a Tournament with an Armoury that holds one;
   * 'unknown' when they could not be read, so a tablet keeps the list it holds.
   */
  matchWeapons?: MatchWeapons | 'unknown';
}

const logger = new Logger('SummaryTeams');

/** A bout as its teams are asked: its id, its Tournament's, and its own row, where it was read. */
export interface SummaryBout {
  matchId: string;
  tournamentId: string;
  row: Record<string, unknown> | undefined;
  /** Its Tournament has an Armoury: only then are its Match weapons read (ruling 1422). */
  armoury: boolean;
}

const teamIdOf = ({ row }: SummaryBout, side: 'red' | 'blue') =>
  (row?.[`${side}_team_id`] as string | null | undefined) ?? null;

const slugOf = (row: Record<string, unknown> | null | undefined) =>
  (row?.['slug'] as string | null | undefined) ?? null;

/**
 * What the public bout page needs to link each team's name to the team's page (slice 4 plan, A8):
 * the team's slug, from the bout's team embed, and its Tournament's. A Fighter's side has no team,
 * so no slug, and its name stays text.
 */
export function teamLinksOf(
  bout: Record<string, unknown> | undefined,
  tournament: Record<string, unknown> | undefined,
) {
  return {
    redTeamSlug: slugOf(asRow(bout?.['red_team'])),
    blueTeamSlug: slugOf(asRow(bout?.['blue_team'])),
    tournamentSlug: slugOf(tournament),
  };
}

/** The wire holds no person's id and no rating: the summary of a bout is public. */
function boutTeamOf({ size, members }: TeamRoster): BoutTeam {
  return {
    size,
    members: members.map(({ teamSlotId, position, name }) => ({ teamSlotId, position, name })),
  };
}

/** The rosters of these teams by team id, one read for all of them; null when they were not read. */
async function rostersById(
  db: SupabaseClient,
  teamIds: string[],
): Promise<Map<string, TeamRoster> | null> {
  try {
    const rosters = await teamRostersOf(db, { teamIds });
    return new Map(rosters.map((roster) => [roster.teamId, roster]));
  } catch (err) {
    const why = err instanceof PageReadFailed ? databaseReason(err) : logReason(err);
    const named = [...new Set(teamIds)].sort().join(', ');
    logger.warn(`the rosters of the teams ${named} were not read: ${why}`);
    return null;
  }
}

/** The declared pairs of these bouts, one read for all of them; null when they were not read. */
async function pairsById(
  db: SupabaseClient,
  matchIds: string[],
): Promise<Map<string, DeclaredOrders> | null> {
  try {
    return await declaredOrdersOf(db, matchIds);
  } catch (err) {
    const why = err instanceof PageReadFailed ? databaseReason(err) : logReason(err);
    logger.warn(`the declared orders of the bouts ${matchIds.join(', ')} were not read: ${why}`);
    return null;
  }
}

/** The live Match weapons of these bouts, one read for all of them; null when they were not read. */
async function weaponsById(
  db: SupabaseClient,
  matchIds: string[],
): Promise<Map<string, WeaponOfBout[]> | null> {
  if (matchIds.length === 0) return new Map();
  try {
    return await matchWeaponsByBout(db, matchIds);
  } catch (err) {
    const why = err instanceof PageReadFailed ? databaseReason(err) : logReason(err);
    logger.warn(`the Match weapons of the bouts ${matchIds.join(', ')} were not read: ${why}`);
    return null;
  }
}

/**
 * Each bout's `matchWeapons` field: read for the bouts of a Tournament with an Armoury only, by
 * the team on each colour now; absent with none; 'unknown' when the read failed.
 */
async function weaponFieldsOf(
  db: SupabaseClient,
  teamed: SummaryBout[],
): Promise<(bout: SummaryBout) => Pick<SummaryTeams, 'matchWeapons'>> {
  const armed = teamed.filter((bout) => bout.armoury);
  const weapons = await weaponsById(
    db,
    armed.map((bout) => bout.matchId),
  );
  return (bout) => {
    if (!armed.includes(bout)) return {};
    if (weapons === null) return { matchWeapons: 'unknown' };
    const sides = { redTeamId: teamIdOf(bout, 'red'), blueTeamId: teamIdOf(bout, 'blue') };
    return matchWeaponsField(weaponsBySide(weapons.get(bout.matchId) ?? [], sides));
  };
}

/**
 * The teams of each of `bouts`, by bout id, and the declared pair of each bout with a team. A failed
 * read never costs the summary, which is what the pad opens a bout with: its team sides, or its pair,
 * are 'unknown' (a side that is no team, and a bout of no team, stay null), and the log says why,
 * once for all the bouts. A team the read did not return, or of another Tournament, is null on its
 * side, and the log names both.
 */
export async function summaryTeams(
  db: SupabaseClient,
  bouts: SummaryBout[],
): Promise<Map<string, SummaryTeams>> {
  const sides = (bout: SummaryBout) => [teamIdOf(bout, 'red'), teamIdOf(bout, 'blue')] as const;
  const teamed = bouts.filter((bout) => sides(bout).some((id) => id !== null));
  const [rosters, pairs, weaponsOf] = await Promise.all([
    rostersById(
      db,
      bouts.flatMap(sides).filter((id) => id !== null),
    ),
    pairsById(
      db,
      teamed.map((bout) => bout.matchId),
    ),
    weaponFieldsOf(db, teamed),
  ]);
  const ordersOf = (bout: SummaryBout): DeclaredOrdersAnswer => {
    if (!teamed.includes(bout)) return null;
    return pairs === null ? 'unknown' : (pairs.get(bout.matchId) ?? null);
  };
  const teamOf = (bout: SummaryBout, teamId: string | null): SummaryTeam => {
    if (teamId === null) return null;
    if (rosters === null) return 'unknown';
    const roster = rosters.get(teamId);
    // The database ties a bout's team to `teams` only, not to the bout's Tournament (0282).
    if (roster?.tournamentId === bout.tournamentId) return boutTeamOf(roster);
    const why = roster ? 'is of another Tournament' : 'did not come back';
    logger.warn(
      `the roster of team ${teamId} on bout ${bout.matchId} ${why}, so its members are not sent`,
    );
    return null;
  };
  return new Map(
    bouts.map((bout) => {
      const [red, blue] = sides(bout);
      return [
        bout.matchId,
        {
          redTeam: teamOf(bout, red),
          blueTeam: teamOf(bout, blue),
          orders: ordersOf(bout),
          ...weaponsOf(bout),
        },
      ];
    }),
  );
}
