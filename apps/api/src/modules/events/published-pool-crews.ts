/**
 * Who referees each Pool, for the public Pools page and the referee count of the public Event
 * home: one crew, role by role (ruling 1064). A crew held bout by bout counts as one held on the
 * whole Pool: Marc on seven bouts of Pool 3 and Paul on the three before him are both on Pool 3.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { ACTIVE_STATUSES } from '../matches/referee-assignment-index';
import { winningAssignmentRows } from '../matches/resolve-match-referees';

export interface PublishedDuty {
  role: string | null;
  person_id: string | null;
  status: string;
}

interface DutyRow extends PublishedDuty {
  id: string;
  scopeType: string;
  matchId: string | null;
  poolId: string | null;
  liceId: null;
}

type RawDuty = {
  id: string;
  scope_type: string;
  match_id: string | null;
  pool_id: string | null;
  role: string | null;
  status: string;
  person_id: string | null;
};

/** The Event's active duties on a Pool or a bout, every page. */
async function readDuties(db: SupabaseClient, eventId: string): Promise<DutyRow[]> {
  const rows = await readEveryRowOfListOrFault<RawDuty>(
    'the read of referee_assignments',
    ['pool', 'match'],
    (scopes) =>
      db
        .from('referee_assignments')
        .select('id, scope_type, match_id, pool_id, role, status, person_id')
        .eq('event_id', eventId)
        .in('scope_type', scopes)
        .in('status', [...ACTIVE_STATUSES]),
  );
  return rows.map((row) => ({
    id: row.id,
    scopeType: row.scope_type,
    matchId: row.match_id,
    poolId: row.pool_id,
    liceId: null,
    role: row.role,
    status: row.status,
    person_id: row.person_id,
  }));
}

/** Each Pool's bouts, every page. A voided bout is no bout. */
async function readBouts(
  db: SupabaseClient,
  poolIds: readonly string[],
): Promise<Map<string, string[]>> {
  const rows = await readEveryRowOfListOrFault<{ id: string; pool_id: string }>(
    'the read of matches',
    poolIds,
    (ids) => db.from('matches').select('id, pool_id').in('pool_id', ids).neq('status', 'voided'),
  );
  const byPool = new Map<string, string[]>();
  for (const row of rows) byPool.set(row.pool_id, [...(byPool.get(row.pool_id) ?? []), row.id]);
  return byPool;
}

/** Each Pool's referees, each person once per role; a Pool with nobody is not in the map. */
export async function publishedPoolCrews(
  db: SupabaseClient,
  eventId: string,
  poolIds: readonly string[],
): Promise<Map<string, PublishedDuty[]>> {
  const crews = new Map<string, PublishedDuty[]>();
  if (poolIds.length === 0) return crews;
  const duties = await readDuties(db, eventId);
  if (duties.length === 0) return crews;
  const boutsByPool = await readBouts(db, poolIds);
  for (const poolId of poolIds) {
    const bouts = boutsByPool.get(poolId) ?? [];
    // A Pool with no bout yet still has the crew put on it whole.
    const held =
      bouts.length === 0
        ? duties.filter((duty) => duty.poolId === poolId)
        : bouts.flatMap((matchId) =>
            winningAssignmentRows(duties, { matchId, poolId, liceId: null }),
          );
    const crew = new Map(held.map((duty) => [`${duty.role}\x00${duty.person_id}`, duty]));
    if (crew.size === 0) continue;
    crews.set(
      poolId,
      [...crew.values()].map(({ role, person_id, status }) => ({ role, person_id, status })),
    );
  }
  return crews;
}
