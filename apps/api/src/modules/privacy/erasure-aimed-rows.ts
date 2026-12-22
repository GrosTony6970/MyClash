import type { SupabaseService } from '../supabase/supabase.service';
import type { RedactionCounts } from './erasure-redaction';

const AIMED: readonly [table: string, column: string][] = [
  ['global_person_claim_tokens', 'global_person_id'],
  ['global_person_claim_requests', 'global_person_id'],
  ['directory_follows', 'followed_global_person_id'],
];

/**
 * Other people's rows aimed at the erased profiles (rulings 113, 113a): claim
 * links, claim requests and follows. Erasure hides the profile, so nobody can
 * see or act on them again, yet they still name it. A merge keeps the claim
 * links and requests (it can be undone) and moves the follows to the surviving
 * profile, keeping only a follower's duplicate (ruling 116).
 */
export async function deleteRowsAimedAt(
  db: SupabaseService['service'],
  globalPersonIds: string[],
): Promise<RedactionCounts> {
  const counts: RedactionCounts = {};
  for (const [table, column] of AIMED) {
    if (globalPersonIds.length === 0) {
      counts[table] = 0;
      continue;
    }
    const { data, error } = await db.from(table).delete().in(column, globalPersonIds).select('id');
    if (error) throw new Error(`delete ${table}: ${error.message}`);
    counts[table] = (data ?? []).length;
  }
  return counts;
}
