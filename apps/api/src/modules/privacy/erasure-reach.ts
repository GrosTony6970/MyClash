/**
 * erasure-reach.ts — which profiles and Event rows an erasure reaches, and the one write that stays
 * inside an account deletion's. What it clears there is `erasure-redaction.ts`'s; the order is the service's.
 */

import { Logger } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { personEmailMatchesUser } from '../auth/person-email-match';
import { accountServerReason, judgesTheAccount } from '../supabase/gotrue-failure';
import type { SupabaseService } from '../supabase/supabase.service';

const logger = new Logger('Erasure');

type Db = SupabaseService['service'];
type Answer = { data: unknown; error: { code?: string | null } | null };

export interface ErasureReach {
  globalPersonIds: string[];
  personIds: string[];
}

/** Who is erased: the account, and its own address when it is proven (`verifiedAddress`). */
export interface ErasedAccount {
  uid: string;
  address: string | null;
}

/** One read's worth: what is new, and the addresses, as stored, of the linked rows in it. */
export interface FreshReach extends ErasureReach {
  addresses: string[];
}

/**
 * The account's own address, when the auth server holds it as confirmed (ruling 1269). Never the
 * address on a profile: an organiser's row or an admin puts it there, and proves nothing. An account
 * that is gone (a removal that landed late, tried again) has none. No answer is no "no": it throws,
 * before anything is written.
 */
export async function verifiedAddress(
  supabase: SupabaseService,
  uid: string,
): Promise<string | null> {
  const answer = await supabase.getAuthAdminUser(uid);
  if (!answer.ok && judgesTheAccount('read', answer.status)) return null;
  if (!answer.data) {
    logger.error(`the read of the account failed: ${accountServerReason(answer)}`);
    throw new OwnWordsError('the read of the account failed');
  }
  return answer.data.email_confirmed_at ? (answer.data.email ?? null) : null;
}

export const reachesNothing = (reach: ErasureReach): boolean =>
  reach.globalPersonIds.length === 0 && reach.personIds.length === 0;

/** Adds to `reach` the ids of `more` that it does not hold yet. */
export function addReach(reach: ErasureReach, more: ErasureReach): void {
  for (const key of ['globalPersonIds', 'personIds'] as const)
    reach[key] = [...new Set([...reach[key], ...more[key]])];
}

/** What of `reach` `known` does not hold. */
export const beyond = (known: ErasureReach, reach: ErasureReach): ErasureReach => ({
  globalPersonIds: reach.globalPersonIds.filter((id) => !known.globalPersonIds.includes(id)),
  personIds: reach.personIds.filter((id) => !known.personIds.includes(id)),
});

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
 * What the erasure of `account` reaches beyond `known` (what it has already cleared):
 * - the profile the account claims, and those merged into it (`withMergedAway`);
 * - the Event rows the account claims, and one linked to a reached profile that no account claims,
 *   when it carries the account's verified address (rulings 1261, 1269).
 *
 * The link alone is no proof. An Event's manager writes `persons.global_person_id` (an add, an
 * import, a Registration, an archive restored), a platform admin does by a merge, and a Fighter does
 * on her own claimed row, to a new profile she owns (`FightersService.promote`); but the import
 * finds the profile by a HEMA Ratings id, a name and a Club its OWNER types. A row another account
 * claims is that account's (ruling 49(b)). One that carries another address or none, or is not
 * linked, is left alone.
 */
export async function findReach(
  db: Db,
  { uid, address }: ErasedAccount,
  known: ErasureReach,
): Promise<FreshReach> {
  const held = await db.from('global_persons').select('id').eq('claimed_by_user_id', uid);
  const profiles = await withMergedAway(db, [
    ...known.globalPersonIds,
    ...idsOf('the read of global_persons', held),
  ]);

  const claimed = await db.from('persons').select('id').eq('claimed_by_user_id', uid);
  const rows = new Set(idsOf('the read of persons', claimed));
  const linked = address ? await linkedRowsAt(db, profiles, address) : [];
  for (const { id } of linked) rows.add(id);

  return {
    ...beyond(known, { globalPersonIds: profiles, personIds: [...rows] }),
    addresses: [...new Set(linked.map((row) => row.email))],
  };
}

/** The unclaimed rows linked to `profiles` that carry `address`: compared here, not by `ilike`. */
async function linkedRowsAt(db: Db, profiles: string[], address: string) {
  if (profiles.length === 0) return [];
  const { data, error } = await db
    .from('persons')
    .select('id, email')
    .in('global_person_id', profiles)
    .is('claimed_by_user_id', null);
  if (error) throw databaseFailed('the read of persons', error);
  return ((data ?? []) as { id: string; email: string | null }[]).filter(
    (row): row is { id: string; email: string } => personEmailMatchesUser(row.email, address),
  );
}

/**
 * Writes `patch` on those of the rows that are still the account's AT THE WRITE: those it holds,
 * and those no account holds that carry one of `addresses` (`persons`; any of them on a profile). A
 * row another account claimed, or that an organiser gave another address, since it was read is left
 * alone. The ids it wrote: what follows a row (its sessions, its audit payloads) goes by them.
 */
export async function updateUnlessAnotherHolds(
  db: Db,
  table: 'global_persons' | 'persons',
  ids: readonly string[],
  uid: string,
  patch: Record<string, unknown>,
  addresses?: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];
  const noAddress = addresses?.length === 0;
  const rows = () =>
    db
      .from(table)
      .update(patch)
      .in('id', [...ids]);
  const free = () => rows().is('claimed_by_user_id', null);
  const written = new Set<string>();
  for (const write of [
    () => rows().eq('claimed_by_user_id', uid),
    ...(noAddress ? [] : [() => (addresses ? free().in('email', [...addresses]) : free())]),
  ]) {
    const answer = await write().select('id');
    for (const id of idsOf(`the write of ${table}`, answer)) written.add(id);
  }
  return [...written];
}

/**
 * How many times an erasure clears what it reaches: it reads once more to find nothing new. Something
 * new each time is a writer that does not stop (a running import): the erasure fails, reported, with
 * the claims left as they were, so it can be tried again.
 */
const MAX_PASSES = 5;

export function assertPassLeft(pass: number): void {
  if (pass > MAX_PASSES) throw new OwnWordsError('the erasure kept finding new rows');
}
