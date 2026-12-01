/**
 * erasure-reach.ts — which profiles and Event rows an erasure reaches, and the one write that stays
 * inside an account deletion's. What it clears there is `erasure-redaction.ts`'s; the order is the service's.
 */

import { databaseFailed } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';

type Db = SupabaseService['service'];
type Answer = { data: unknown; error: { code?: string | null } | null };

export interface ErasureReach {
  globalPersonIds: string[];
  personIds: string[];
}

export const reachesNothing = (reach: ErasureReach): boolean =>
  reach.globalPersonIds.length === 0 && reach.personIds.length === 0;

function idsOf(what: string, { data, error }: Answer): string[] {
  if (error) throw databaseFailed(what, error);
  return ((data ?? []) as { id: string }[]).map((row) => row.id);
}

/**
 * `roots` and every profile merged into one of them, transitively, that no account holds (ruling
 * 1262). A merge of two claimed profiles leaves the merged one its account: that one is the other
 * account's, and so is what was merged into it before, so the walk stops there.
 */
export async function withMergedAway(db: Db, roots: readonly string[]): Promise<string[]> {
  const found = new Set(roots);
  let level = [...found];
  while (level.length > 0) {
    const merged = await db
      .from('global_persons')
      .select('id')
      .in('merged_into_id', level)
      .is('claimed_by_user_id', null);
    level = idsOf('the read of global_persons', merged).filter((id) => !found.has(id));
    for (const id of level) found.add(id);
  }
  return [...found];
}

/**
 * What the erasure of `uid` reaches beyond `known` (what it has already cleared):
 * - the profile the account claims, and those merged into it (`withMergedAway`);
 * - the Event rows the account claims, and those linked to a reached profile that no account claims
 *   (ruling 1261: an organiser may link a row that carries another address, or none).
 *
 * A row another account claims is that account's, whatever profile an organiser linked it to
 * (ruling 49(b)); a row that only shares a name or an address is nobody's proof. Neither is reached.
 */
export async function findReach(db: Db, uid: string, known: ErasureReach): Promise<ErasureReach> {
  const held = await db.from('global_persons').select('id').eq('claimed_by_user_id', uid);
  const profiles = await withMergedAway(db, [
    ...known.globalPersonIds,
    ...idsOf('the read of global_persons', held),
  ]);

  const claimed = await db.from('persons').select('id').eq('claimed_by_user_id', uid);
  const rows = new Set(idsOf('the read of persons', claimed));
  if (profiles.length > 0) {
    const linked = await db
      .from('persons')
      .select('id')
      .in('global_person_id', profiles)
      .is('claimed_by_user_id', null);
    for (const id of idsOf('the read of persons', linked)) rows.add(id);
  }

  return {
    globalPersonIds: profiles.filter((id) => !known.globalPersonIds.includes(id)),
    personIds: [...rows].filter((id) => !known.personIds.includes(id)),
  };
}

/**
 * Writes `patch` on those of the rows `uid` holds or no account holds AT THE WRITE: a row another
 * account claimed since it was read is left alone. Two writes, the held ones first: a row freed
 * between the two (203a) is met by the second.
 */
export async function updateUnlessAnotherHolds(
  db: Db,
  table: 'global_persons' | 'persons',
  ids: readonly string[],
  uid: string,
  patch: Record<string, unknown>,
): Promise<void> {
  if (ids.length === 0) return;
  const rows = () =>
    db
      .from(table)
      .update(patch)
      .in('id', [...ids]);
  for (const write of [
    () => rows().eq('claimed_by_user_id', uid),
    () => rows().is('claimed_by_user_id', null),
  ]) {
    const { error } = await write();
    if (error) throw databaseFailed(`the write of ${table}`, error);
  }
}
