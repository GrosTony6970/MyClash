/**
 * A winner decision (`winner-decision.ts`) as an organiser reads it: which bout, who won, and why.
 * One read of a record's words, for the Live board and for the notice to the organisers.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { sideName } from './bout-side-labels';
import { ROUND_CODE_EMBEDS, roundCodeFromMatchRow } from './round-code.helper';
import { sideLabel, type RegistrationEmbed, type TeamEmbed } from './side-label';

type Row = Record<string, unknown>;

export interface DecisionRecord {
  id: string;
  matchId: string;
  liceId: string | null;
  /** The bout's code (`LSW-P4-M01`), never its stored label. */
  label: string;
  winnerName: string | null;
  loserName: string | null;
  /** What the table wrote. For the organisers only, never for a locked phone nor for the public. */
  reason: string | null;
}

/**
 * A record's own two sides, and its bout with its code's inputs. The names come from the RECORD, never
 * from the bout: undoing an earlier bracket bout empties the sides of a later one, and the notice that
 * its decision was cancelled is written after that.
 */
const RECORD_COLUMNS =
  'id,note,' +
  'winner:registrations!match_forfeits_winner_registration_id_fkey(id,persons(given_name,family_name)),' +
  'winner_team:teams!match_forfeits_winner_team_id_fkey(id,name,color,logo_url),' +
  'loser:registrations!match_forfeits_forfeiting_registration_id_fkey(id,persons(given_name,family_name)),' +
  'loser_team:teams!match_forfeits_forfeiting_team_id_fkey(id,name,color,logo_url),' +
  `matches!inner(id,lice_id,match_number_label,${ROUND_CODE_EMBEDS},phases(config_json,tournaments(weapon,name)))`;

const nameOf = (row: Row, side: 'winner' | 'loser'): string | null =>
  sideName(
    sideLabel(
      (row[side] as RegistrationEmbed<never> | null | undefined) ?? null,
      (row[`${side}_team`] as TeamEmbed | null | undefined) ?? null,
    ),
  );

export function decisionOf(row: Row): DecisionRecord {
  const bout = row['matches'] as Row;
  return {
    id: row['id'] as string,
    matchId: bout['id'] as string,
    liceId: (bout['lice_id'] as string | null) ?? null,
    label: roundCodeFromMatchRow(bout),
    winnerName: nameOf(row, 'winner'),
    loserName: nameOf(row, 'loser'),
    reason: (row['note'] as string | null) ?? null,
  };
}

/** The live decisions on these pistes that nobody acknowledged yet, the oldest first. */
export async function decisionsToAcknowledge(
  db: SupabaseClient,
  liceIds: readonly string[],
): Promise<DecisionRecord[]> {
  if (liceIds.length === 0) return [];
  const { data, error } = await db
    .from('match_forfeits')
    .select(RECORD_COLUMNS)
    .eq('reason', 'referee_decision')
    .eq('score_policy', 'keep_current')
    .is('voided_at', null)
    .is('acknowledged_at', null)
    .in('matches.lice_id', [...liceIds])
    .order('created_at', { ascending: true });
  if (error) throw databaseFailed('the read of match_forfeits', error);
  return ((data ?? []) as unknown as Row[]).map(decisionOf);
}

/** One record, taken back or not; null when it is gone. */
export async function readDecision(db: SupabaseClient, id: string): Promise<DecisionRecord | null> {
  const { data, error } = await db
    .from('match_forfeits')
    .select(RECORD_COLUMNS)
    .eq('id', id)
    .maybeSingle();
  if (error) throw databaseFailed('the read of match_forfeits', error);
  return data ? decisionOf(data as unknown as Row) : null;
}

/** The decisions of one piste, as the Live board sends them (`BoardDecision`). */
export const decisionsOn = (liceId: string, decisions: readonly DecisionRecord[]) =>
  decisions
    .filter((decision) => decision.liceId === liceId)
    .map(({ id, matchId, label, winnerName, reason }) => ({
      ...{ id, matchId, label },
      ...{ winnerName, reason },
    }));
