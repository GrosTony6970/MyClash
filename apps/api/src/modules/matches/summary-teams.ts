import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { BoutTeam, BoutTeamAnswer } from '@myclash/types/lineups';
import { databaseReason, logReason } from '../../common/log-reason';
import { PageReadFailed } from '../../common/read-every-row-by-id';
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
 * the pad needs to say who is on.
 */
export interface SummaryTeams {
  redTeam: SummaryTeam;
  blueTeam: SummaryTeam;
}

const logger = new Logger('SummaryTeams');

/** A bout as its teams are asked: its id, its Tournament's, and its own row, where it was read. */
export interface SummaryBout {
  matchId: string;
  tournamentId: string;
  row: Record<string, unknown> | undefined;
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

/**
 * The teams of each of `bouts`, by bout id. A failed read never costs the summary, which is what the
 * pad opens a bout with: its team sides are 'unknown' (a side that is no team stays null), and the
 * log says why, once for all the bouts. A team the read did not return, or of another Tournament, is
 * null on its side, and the log names both.
 */
export async function summaryTeams(
  db: SupabaseClient,
  bouts: SummaryBout[],
): Promise<Map<string, SummaryTeams>> {
  const sides = (bout: SummaryBout) => [teamIdOf(bout, 'red'), teamIdOf(bout, 'blue')] as const;
  const rosters = await rostersById(
    db,
    bouts.flatMap(sides).filter((id) => id !== null),
  );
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
      return [bout.matchId, { redTeam: teamOf(bout, red), blueTeam: teamOf(bout, blue) }];
    }),
  );
}
