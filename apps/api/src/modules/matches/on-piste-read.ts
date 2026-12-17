import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { onPisteOf, type OnPisteAnswer, type OnPisteRow } from '@myclash/types/lineups';
import { reportDatabaseFault } from '../../common/database-failed';
import { asRow } from './bout-rules';
import { lineupNameOf, type LineupSlotEmbed } from './lineup-name';
import { sideKindsOf } from './named-side';
import { summaryTeams, type SummaryTeams } from './summary-teams';

const logger = new Logger('OnPisteRead');

/** A bout's line-up rows with their members' names: the TV's read and "who scored"'s duels. */
export const NAMED_LINEUP_SELECT =
  'team_id, turn, position, team_slot_id, occurred_at, voided, duel, team_slots(person_id, persons(given_name, family_name))';

interface LiveLineup {
  team_id: string;
  turn: number;
  position: number;
  team_slot_id: string | null;
  occurred_at: string;
  voided: boolean;
  duel: number | null;
  team_slots: LineupSlotEmbed;
}

/** A row of `NAMED_LINEUP_SELECT`, as `onPisteOf` and `duelPairOf` read it. */
export function namedLineupRowOf(row: Record<string, unknown>): OnPisteRow {
  const lineup = row as unknown as LiveLineup;
  return {
    teamId: lineup.team_id,
    turn: lineup.turn,
    position: lineup.position,
    teamSlotId: lineup.team_slot_id,
    ...lineupNameOf(lineup.team_slots),
    occurredAt: lineup.occurred_at,
    voided: lineup.voided,
    duel: lineup.duel,
  };
}

/**
 * Who is on the piste for each side of a bout, as the TV says it, and what the TV needs to say who
 * is next and since when each Fighter is on (slice 4 plan, call 27): each team side as the bout's
 * summary carries it, and the live line-up rows.
 */
export interface BoutOnPiste extends SummaryTeams {
  redOnPiste: OnPisteAnswer;
  blueOnPiste: OnPisteAnswer;
  /** The bout's live line-up rows; 'unknown' when they could not be read; null on a bout of no team. */
  lineups: OnPisteRow[] | 'unknown' | null;
}

const NO_TEAM: BoutOnPiste = {
  redOnPiste: null,
  blueOnPiste: null,
  redTeam: null,
  blueTeam: null,
  lineups: null,
  orders: null,
};

/** The live line-ups of a bout; 'unknown' when the read failed, reported. */
async function liveLineupsOf(
  db: SupabaseClient,
  matchId: string,
): Promise<OnPisteRow[] | 'unknown'> {
  const { data, error } = await db
    .from('match_lineups')
    .select(NAMED_LINEUP_SELECT)
    .eq('match_id', matchId)
    .eq('voided', false);
  if (error) {
    reportDatabaseFault('the read of match_lineups', error, 'staff/display');
    return 'unknown';
  }
  return ((data ?? []) as Record<string, unknown>[]).map(namedLineupRowOf);
}

/**
 * The bout's teams, as its summary carries them (`summaryTeams`): one roster read, of its team
 * sides only. Checked against the bout's Tournament, which the display read embeds through its
 * phase (`phases(…tournaments(id,…))`, `getMatchDisplayPayload`). A row without it (a select that
 * lost the embed) sends no member and reads no roster: there is nothing to check them against.
 */
async function teamsOf(db: SupabaseClient, bout: Record<string, unknown>): Promise<SummaryTeams> {
  const matchId = bout['id'] as string;
  const tournament = asRow(asRow(bout['phases'])?.['tournaments']);
  const tournamentId = tournament?.['id'];
  if (typeof tournamentId !== 'string') {
    logger.warn(
      `bout ${matchId} came without its Tournament, so the members of its teams are not sent`,
    );
    return { redTeam: null, blueTeam: null, orders: null };
  }
  const armoury = (tournament?.['armoury'] ?? null) !== null;
  const teams = await summaryTeams(db, [{ matchId, tournamentId, row: bout, armoury }]);
  // `summaryTeams` answers every bout it is asked.
  return teams.get(matchId)!;
}

/**
 * Who is on for each team of `bout` (a `matches` row), its teams and its live line-up rows. A bout
 * of no team reads neither. Who is on is null for a side that is no team, and for a team with no
 * line-up yet. A failed line-up read is 'unknown' for each team and for the rows, reported; a
 * failed roster read is 'unknown' for each team, logged. Either way the TV keeps the score, and
 * never takes one lost read for "nobody yet".
 */
export async function onPisteOfBout(
  db: SupabaseClient,
  bout: Record<string, unknown>,
): Promise<BoutOnPiste> {
  const { redTeamId, blueTeamId } = sideKindsOf(bout);
  if (redTeamId === null && blueTeamId === null) return NO_TEAM;
  const [lineups, teams] = await Promise.all([
    liveLineupsOf(db, bout['id'] as string),
    teamsOf(db, bout),
  ]);
  const onFor = (teamId: string | null) => {
    if (teamId === null) return null;
    return lineups === 'unknown' ? 'unknown' : onPisteOf(lineups, teamId);
  };
  return { redOnPiste: onFor(redTeamId), blueOnPiste: onFor(blueTeamId), ...teams, lineups };
}
