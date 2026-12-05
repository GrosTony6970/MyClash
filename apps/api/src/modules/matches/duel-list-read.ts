import type { SupabaseClient } from '@supabase/supabase-js';
import { seriesPlan } from '@myclash/rules';
import { duelListOf } from '@myclash/types/duels';
import type { BoutDuel } from '@myclash/types/public-team';
import { databaseFailed } from '../../common/database-failed';
import { seatsOf } from '../penalties/duel-ladder-read';
import { NAMED_LINEUP_SELECT, namedLineupRowOf } from './on-piste-read';
import type { PricedSheet } from './priced-sheets';
import { matchFormatContext } from './time-limit-result';

/**
 * The duels "who scored" lists for a series of duels (slice 6 plan, call 23), from its closed
 * duels and its live line-ups (`duelListOf`). Null on a bout that is not one, and nothing is read.
 *
 * `bout` is the route's read of the bout: its copy of its rules, its phase and each side's seats
 * (`teams.size`). Race: the sheet is a second read. A colour swap between the two (0297) moves the
 * team ids, the closed duels and the seats together, so each seat count goes with its team by id,
 * and the ids and duels come from the sheet's one read.
 */
export async function duelListOfBout(
  db: SupabaseClient,
  bout: Record<string, unknown>,
  sheet: PricedSheet,
): Promise<BoutDuel[] | null> {
  const { matchFormat, phaseType, matchNumberLabel } = matchFormatContext(bout);
  const plan = seriesPlan({ phaseType, matchNumberLabel }, matchFormat);
  if (!plan.duels) return null;
  const seats = seatsOf(bout);
  const seatsById = new Map([
    [bout['red_team_id'], seats.red],
    [bout['blue_team_id'], seats.blue],
  ]);
  const teamOf = (id: string) => {
    const size = seatsById.get(id) ?? null;
    // `teams.size` is never null: a team with no seats was read without them.
    if (size === null)
      throw new Error(`Bout ${sheet.matchId}: the seats of team ${id} were not read`);
    return { id, size };
  };
  const { data, error } = await db
    .from('match_lineups')
    .select(NAMED_LINEUP_SELECT)
    .eq('match_id', sheet.matchId)
    .eq('voided', false);
  if (error) throw databaseFailed('the read of match_lineups', error);
  const rows = ((data ?? []) as Record<string, unknown>[]).map(namedLineupRowOf);
  return duelListOf(
    sheet.closed,
    rows,
    { red: teamOf(sheet.redTeamId), blue: teamOf(sheet.blueTeamId) },
    plan,
  );
}
