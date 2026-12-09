import type { SupabaseClient } from '@supabase/supabase-js';
import type { GenderCategory } from '@myclash/types/gender';
import type { TeamRule } from '@myclash/types/team-rules';
import { databaseFailed } from '../../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../../common/read-every-row-in-chunks';

/**
 * The gender a women rule reads (slice 7b, ruling 1319, Call 55), and its two reads: the judge's
 * (`gendersOfList`, through `judgementsOf`: the Teams list, a save's answer, "Accept as it is",
 * "Refresh ratings", the readiness row and the drafts) and a roster save's check
 * (`gendersAtSave`). Read only for the teams of a Tournament that holds a women rule
 * (`isWomenRule`), in a read of its own: a Tournament with a Club rule only reads no gender.
 *
 * An erased account's claims are nulled (`erasure.service.ts`): after an erasure no profile lends.
 */

/** `id` for the paging by id; the profile embeds as an object (a many-to-one key). */
export const GENDER_SELECT =
  'id, gender_category, claimed_by_user_id, global_persons(gender_category, claimed_by_user_id)';

export interface GenderRow extends Record<string, unknown> {
  id: string;
  gender_category: GenderCategory | null;
  claimed_by_user_id: string | null;
  global_persons: {
    gender_category: GenderCategory | null;
    claimed_by_user_id: string | null;
  } | null;
}

export const isWomenRule = (rule: TeamRule) => rule.kind === 'women';

/**
 * The one owner of 1319: the entry's value; else the linked profile's, only when the entry is
 * claimed and the account that claimed it is the account that holds the profile; else null. A link
 * nobody claimed (a namesake linked by name and Club, a profile minted from another Event's entry)
 * never lends: two missing claims are no match. Nothing is copied onto the entry.
 */
export function eventGenderOf(row: GenderRow): GenderCategory | null {
  if (row.gender_category !== null) return row.gender_category;
  const claimer = row.claimed_by_user_id;
  const profile = row.global_persons;
  if (claimer === null || profile === null) return null;
  return profile.claimed_by_user_id === claimer ? profile.gender_category : null;
}

const gendersOf = (rows: readonly GenderRow[]) =>
  new Map(rows.map((row) => [row.id, eventGenderOf(row)]));

/** The judge's read: the Slot holders of every team that needs one, read page by page. */
export async function gendersOfList(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<Map<string, GenderCategory | null>> {
  const rows = await readEveryRowOfListOrFault<GenderRow>(
    'a paged read of persons (genders)',
    personIds,
    (piece) => db.from('persons').select(GENDER_SELECT).in('id', piece),
  );
  return gendersOf(rows);
}

/**
 * A roster save: the Slot holders sent (never a Reserve), read within the Tournament's Event only
 * (Call 18): a Person of another Event is not known. At most 10 ids: one read.
 */
export async function gendersAtSave(
  db: SupabaseClient,
  eventId: string,
  personIds: readonly string[],
): Promise<Map<string, GenderCategory | null>> {
  if (personIds.length === 0) return new Map();
  const { data, error } = await db
    .from('persons')
    .select(GENDER_SELECT)
    .in('id', [...new Set(personIds)])
    .eq('event_id', eventId);
  // Its own label: the save's Club read of persons is "the read of persons".
  if (error) throw databaseFailed('the read of persons (genders)', error);
  // The client infers the embed as a list; PostgREST sends a many-to-one embed as one object.
  return gendersOf((data ?? []) as unknown as GenderRow[]);
}
