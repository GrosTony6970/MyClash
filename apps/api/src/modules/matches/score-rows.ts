import type { SupabaseClient } from '@supabase/supabase-js';
import { doublesLimitWipes, type MatchFormatConfig } from '@myclash/rules';
import type { Match as RulesetMatch } from '@myclash/rulesets';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { cardPoints } from './card-points';

/**
 * The points of a Match that no hit gave: its cards (`match_penalties`) and its score corrections
 * (`match_score_corrections`, ruling 2054). The scorer reads both as ONE list of rows, each naming
 * its side and holding its `score_delta`; a correction carries a mark, for the one rule that parts
 * them (`pointsBesideHits`) and for "who scored", which prints them apart.
 */
type Row = Record<string, unknown>;

const CORRECTION_SELECT = 'id, match_id, points, registration_id, team_id, round_number';

/** A score correction as a score row. */
export const asScoreRow = (correction: Row): Row => ({
  ...correction,
  score_delta: correction['points'],
  score_correction: true,
});

export const isScoreCorrection = (row: Row): boolean => row['score_correction'] === true;

/** The live corrections of one Match, as score rows. A failed read is a fault, never "none". */
export async function readScoreCorrections(db: SupabaseClient, matchId: string): Promise<Row[]> {
  const { data, error } = await db
    .from('match_score_corrections')
    .select(CORRECTION_SELECT)
    .eq('match_id', matchId)
    .eq('voided', false);
  if (error) {
    throw new Error(`Could not read the score corrections of match ${matchId}: ${error.message}`);
  }
  return ((data ?? []) as Row[]).map(asScoreRow);
}

/** The same for many Matches, paged by id. */
export async function readScoreCorrectionsOf(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Row[]> {
  const rows = await readEveryRowOfListOrFault<Row>(
    'the read of match_score_corrections',
    matchIds,
    (piece) =>
      db
        .from('match_score_corrections')
        .select(CORRECTION_SELECT)
        .in('match_id', piece)
        .eq('voided', false),
  );
  return rows.map(asScoreRow);
}

/**
 * What the score rows give each side. A doubles limit that wipes the board wipes a correction with
 * it: those are points, and the limit sets the points to zero. A card is a sanction and stays, as
 * before. `doubles`: of the round these rows belong to.
 */
export function pointsBesideHits(
  match: RulesetMatch,
  rows: Row[],
  matchFormat: MatchFormatConfig,
  doubles: number,
): { red: number; blue: number } {
  const wiped = doublesLimitWipes(match, matchFormat, doubles);
  return cardPoints(match, wiped ? rows.filter((row) => !isScoreCorrection(row)) : rows);
}
