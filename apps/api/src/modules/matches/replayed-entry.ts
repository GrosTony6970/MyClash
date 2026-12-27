import type { SupabaseClient } from '@supabase/supabase-js';
import type { FrozenResultsGuard } from './frozen-results.guard';
import type { ScoringService } from './scoring.service';

export interface ReplayDeps {
  db: SupabaseClient;
  scoring?: Pick<ScoringService, 'recomputeSheetAgain'> | undefined;
  frozenResults?: Pick<FrozenResultsGuard, 'isEventOver'> | undefined;
}

/**
 * A hit or a card sent again, already saved, scores its bout again: the write of the entry and the
 * score of the bout are two steps, and a recompute that threw (a ruleset read that failed is a 5xx
 * since 62ad709c) left the bout's score stale, a cap reached and never completed. A recompute reads
 * the whole sheet, so a sheet that is unchanged changes nothing (`recomputeSheetAgain`).
 *
 * Only while the saved entry still speaks for its bout, as a press sent again
 * (`savedPressSpeaksForBout`). Not when a door put the bout back in play after the entry was
 * saved: the desk's Reopen of a bout fought to its cap is not read again (ruling 331), and the
 * resend completed it before the referee could correct it. Not on a voided bout, whose sheet
 * stays. Not on an Event that is over: its results are frozen, and a replay there writes
 * nothing (`matches.replay-over-event.test.ts`). A recompute that threw wrote no mark, so the
 * case this heals passes.
 */
export async function scoreReplayedEntry(
  deps: ReplayDeps,
  matchId: string,
  saved: Record<string, unknown>,
  causedAt: string | undefined,
): Promise<void> {
  const { data, error } = await deps.db
    .from('matches')
    .select('status, back_in_play_at')
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw new Error(`Could not read a match's status: ${error.message}`);
  const bout = data as { status?: string; back_in_play_at?: string | null } | null;
  if (!bout || bout.status === 'voided') return;
  const mark = bout.back_in_play_at;
  const savedAt = saved['recorded_at'];
  if (typeof mark === 'string') {
    if (typeof savedAt !== 'string' || Date.parse(mark) >= Date.parse(savedAt)) return;
  }
  if (await deps.frozenResults?.isEventOver(matchId)) return;
  await deps.scoring?.recomputeSheetAgain(matchId, causedAt);
}
