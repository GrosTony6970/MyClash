import { hasStartedStatus, type SuggestConfig } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { FOUGHT_STATUSES } from '../matches/fought-match';
import { resolveMatchLengths } from '../schedule/match-lengths';
import type { HeldWindow } from '../schedule/held-windows';
import { plannedLengthOf } from '../schedule/planned-length';

interface HeldRow {
  id: string;
  phase_id: string;
  lice_id: string;
  scheduled_at: string;
  planned_duration_override_minutes: number | null;
  status: string;
}

/**
 * The bouts that Generate leaves where they are on these pistes, whatever their Tournament, each with
 * the piste and the planned window it holds: those that have started, and those a hand placed
 * (`pinned`). It lays the others around them (ADR-020). A voided bout holds no piste, and neither does
 * a started bout with no time.
 */
export async function readHeldBouts(
  db: SupabaseClient,
  eventId: string,
  liceIds: readonly string[],
  sheet: SuggestConfig,
): Promise<HeldWindow[]> {
  if (liceIds.length === 0) return [];
  const { data, error } = await db
    .from('matches')
    .select('id, phase_id, lice_id, scheduled_at, planned_duration_override_minutes, status')
    .in('lice_id', [...liceIds])
    .or(`pinned.is.true,status.in.(${FOUGHT_STATUSES.join(',')})`)
    .neq('status', 'voided')
    .not('scheduled_at', 'is', null);
  if (error) throw databaseFailed('the read of matches', error);
  const rows = (data ?? []) as HeldRow[];
  const lengths = await resolveMatchLengths(
    db,
    eventId,
    rows.map((row) => ({
      id: row.id,
      phaseId: row.phase_id,
      plannedDurationOverrideMinutes: row.planned_duration_override_minutes,
    })),
    sheet,
  );
  return rows.map((row) => {
    const startMs = Date.parse(row.scheduled_at);
    return {
      matchId: row.id,
      liceId: row.lice_id,
      startMs,
      endMs: startMs + plannedLengthOf(lengths, row.id) * 60_000,
      ...(hasStartedStatus(row.status) ? {} : { pinned: true as const }),
    };
  });
}
