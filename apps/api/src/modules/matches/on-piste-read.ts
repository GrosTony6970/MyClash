import type { SupabaseClient } from '@supabase/supabase-js';
import { onPisteOf, type LineupRow, type OnPisteAnswer } from '@myclash/types/lineups';
import { reportDatabaseFault } from '../../common/database-failed';
import { personName } from '../referees/referee-match-assignments';
import { sideKindsOf } from './named-side';

/** The embed of a line-up's member row: null for a number with no named member. */
export type LineupSlotEmbed = {
  person_id: string | null;
  persons: { given_name: string | null; family_name: string | null } | null;
} | null;

/** The member a line-up names. A force delete keeps the row and drops its Person (ruling 1181). */
export function lineupNameOf(slot: LineupSlotEmbed): Pick<LineupRow, 'name' | 'removed'> {
  return {
    name: slot?.persons ? personName(slot.persons) : null,
    removed: slot?.person_id === null,
  };
}

interface LiveLineup {
  team_id: string;
  turn: number;
  position: number;
  team_slot_id: string | null;
  occurred_at: string;
  voided: boolean;
  team_slots: LineupSlotEmbed;
}

/** Who is on the piste for each side of a bout, as the TV says it. */
export interface BoutOnPiste {
  redOnPiste: OnPisteAnswer;
  blueOnPiste: OnPisteAnswer;
}

/**
 * Who is on for each team of `bout` (a `matches` row). Null for a side that is no team, and for a
 * team with no line-up yet. A failed read is 'unknown' for each team, reported: the TV keeps the
 * score, and never takes one lost read for "nobody yet".
 */
export async function onPisteOfBout(
  db: SupabaseClient,
  bout: Record<string, unknown>,
): Promise<BoutOnPiste> {
  const { redTeamId, blueTeamId } = sideKindsOf(bout);
  if (redTeamId === null && blueTeamId === null) return { redOnPiste: null, blueOnPiste: null };
  const { data, error } = await db
    .from('match_lineups')
    .select(
      'team_id, turn, position, team_slot_id, occurred_at, voided, team_slots(person_id, persons(given_name, family_name))',
    )
    .eq('match_id', bout['id'] as string)
    .eq('voided', false);
  if (error) reportDatabaseFault('the read of match_lineups', error, 'staff/display');
  const rows = ((data ?? []) as unknown as LiveLineup[]).map((row) => ({
    teamId: row.team_id,
    turn: row.turn,
    position: row.position,
    teamSlotId: row.team_slot_id,
    ...lineupNameOf(row.team_slots),
    occurredAt: row.occurred_at,
    voided: row.voided,
  }));
  const onFor = (teamId: string | null) => {
    if (teamId === null) return null;
    return error ? 'unknown' : onPisteOf(rows, teamId);
  };
  return { redOnPiste: onFor(redTeamId), blueOnPiste: onFor(blueTeamId) };
}
