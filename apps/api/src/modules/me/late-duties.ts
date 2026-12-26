import type { SupabaseClient } from '@supabase/supabase-js';
import { isLiveStatus } from '@myclash/types';
import { databaseFailed } from '../../common/database-failed';
import { inListChunks } from '../../common/postgrest-in-list';
import type { RefereeSlot } from '../persons/public-schedule.service';

/**
 * The duties whose planned end has passed with a bout still to referee: the piste is late. Tom
 * referees the bout of 10:00; at 10:10 it has not started, and it is still his next duty. Answers
 * their ids. A failed read throws: "could not be read" is not "nothing left to do".
 */
export async function lateDuties(
  db: SupabaseClient,
  slots: readonly RefereeSlot[],
  now: Date,
): Promise<ReadonlySet<string>> {
  const passed = slots.filter((s) => s.endsAt && Date.parse(s.endsAt) <= now.getTime());
  const boutIds = passed.flatMap((s) => (s.matchId ? [s.matchId] : []));
  const poolIds = passed.flatMap((s) => (!s.matchId && s.poolId ? [s.poolId] : []));
  const waiting = new Set<string>();
  for (const [column, ids] of [
    ['id', boutIds],
    ['pool_id', poolIds],
  ] as const) {
    for (const some of inListChunks([...new Set(ids)])) {
      const { data, error } = await db
        .from('matches')
        .select('id, pool_id, status')
        .in(column, some);
      if (error) throw databaseFailed('the read of matches', error);
      for (const row of (data ?? []) as Array<Record<'id' | 'pool_id' | 'status', string>>) {
        if (row.status === 'scheduled' || isLiveStatus(row.status)) waiting.add(row[column]);
      }
    }
  }
  return new Set(passed.filter((s) => waiting.has(s.matchId || (s.poolId ?? ''))).map((s) => s.id));
}
