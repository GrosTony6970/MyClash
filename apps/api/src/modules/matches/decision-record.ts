/**
 * A winner decision (`winner-decision.ts`) as an organiser reads it: which bout, who won, and why.
 * One read of a record's words, for the Live board and for the notice to the organisers.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { sideKey } from '@myclash/types/side-key';
import {
  boutSideLabels,
  sideName,
  TEAM_SIDE_EMBEDS,
  type BoutSideEmbeds,
} from './bout-side-labels';
import { ROUND_CODE_EMBEDS, roundCodeFromMatchRow } from './round-code.helper';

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

/** The bout of a record, with its sides' names and its code's inputs. */
const BOUT_OF_RECORD =
  'matches!inner(id,lice_id,match_number_label,red_registration_id,red_team_id,' +
  'red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),' +
  'blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
  `${TEAM_SIDE_EMBEDS},${ROUND_CODE_EMBEDS},phases(config_json,tournaments(weapon,name)))`;

export function decisionOf(row: Row): DecisionRecord {
  const bout = row['matches'] as Row;
  const labels = boutSideLabels(bout as BoutSideEmbeds<never>);
  const [red, blue] = [sideName(labels.red), sideName(labels.blue)];
  const winner = sideKey(
    row['winner_registration_id'] as string | null,
    row['winner_team_id'] as string | null,
  );
  const redWins =
    winner ===
    sideKey(bout['red_registration_id'] as string | null, bout['red_team_id'] as string | null);
  return {
    id: row['id'] as string,
    matchId: bout['id'] as string,
    liceId: (bout['lice_id'] as string | null) ?? null,
    label: roundCodeFromMatchRow(bout),
    winnerName: redWins ? red : blue,
    loserName: redWins ? blue : red,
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
    .select(`id,note,winner_registration_id,winner_team_id,${BOUT_OF_RECORD}`)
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
    .select(`id,note,winner_registration_id,winner_team_id,${BOUT_OF_RECORD}`)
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
