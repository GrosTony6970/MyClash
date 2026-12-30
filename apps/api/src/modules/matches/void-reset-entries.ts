import type { SupabaseService } from '../supabase/supabase.service';
import { databaseFailed } from '../../common/database-failed';

/** The tables a reset voids beside the hits, in this order. */
const RESET_ENTRY_TABLES = [
  'match_penalties',
  'match_score_corrections',
  'match_protests',
  'match_lineups',
] as const;

/**
 * What a reset voids beside the bout's hits: its cards, its score corrections, its protests (a bout fought again starts at
 * zero protests, the protest counter's design, call 3), and its line-ups (it starts with nobody on the
 * piste: the key on live rows frees turn 1 of each team, 0296).
 *
 * One owner for both reset paths, `MatchesService.resetMatch` and `revertMatchToUnplayed`, as
 * `unplayedMatchColumns` is for what "unplayed" means. The hits are voided apart: `resetMatch`
 * closes the edit requests that wait on them before this runs. Each write is checked; there is no
 * transaction: a failed void throws (`databaseFailed`) and the reset stops there.
 */
export async function voidResetEntries(
  supabase: SupabaseService['service'],
  matchId: string,
  reason: string,
): Promise<void> {
  for (const table of RESET_ENTRY_TABLES) {
    const { error } = await supabase
      .from(table)
      // A score correction keeps no reason: the public reads its table (0376).
      .update({
        voided: true,
        ...(table !== 'match_score_corrections' && { voided_reason: reason }),
      })
      .eq('match_id', matchId)
      .eq('voided', false);
    if (error) throw databaseFailed(`the write of ${table}`, error);
  }
}
