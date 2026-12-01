/**
 * profile-tiers.ts: tiers 1 to 3 of the profile resolver, the ones that read PROFILES by what the
 * row carries. The class doc of `GlobalPersonResolverService` says what each tier is for.
 *
 * A failed read is no answer: a tier that took it for "nobody" minted a second profile for a person
 * who has one. Each answers it through `databaseFailed`, and the caller's door decides what that is
 * (a 500 on a create and a registration; in the import, a row saved without its profile).
 */
import { databaseFailed } from '../../common/database-failed';
import { applyReachable } from '../fighters/directory-predicate';
import type { SupabaseService } from '../supabase/supabase.service';
import type { NameParts } from './same-name';

export interface ProfileTierDeps {
  supabase: SupabaseService;
}

/** A profile with its name: the caller links it only to a row of the same name. */
export type NamedProfile = { id: string } & NameParts;

/** Tier 1: the live profile that holds this HEMA Ratings number, or null. Two link nothing. */
export async function holderOfHemaId(
  { supabase }: ProfileTierDeps,
  hemaRatingsId: string,
): Promise<NamedProfile | null> {
  const { data, error } = await applyReachable(
    supabase.service
      .from('global_persons')
      .select('id, given_name, family_name')
      .eq('hema_ratings_id', hemaRatingsId),
  ).limit(2);
  if (error) throw databaseFailed('the read of global_persons', error);
  const rows = (data ?? []) as Array<{ id: string; given_name: string; family_name: string }>;
  const row = rows.length === 1 ? rows[0]! : null;
  return row && { id: row.id, givenName: row.given_name, familyName: row.family_name };
}

/** Tiers 2 and 3: the one profile of this name and Club, with the date of birth first. */
export async function profileByNameAndClub(
  deps: ProfileTierDeps,
  name: { givenName: string; familyName: string },
  clubId: string,
  dateOfBirth: string | null,
): Promise<string | null> {
  // Tier 2 — name + club + DOB. Each part must be present.
  if (dateOfBirth) {
    const born = await onlyProfile(
      ofNameAndClub(deps, name, clubId).eq('date_of_birth', dateOfBirth).limit(2),
    );
    if (born) return born;
  }
  // Tier 3 — name + club (unique, non-merged). See the class doc for the trade-off.
  return onlyProfile(ofNameAndClub(deps, name, clubId).is('merged_into_id', null).limit(2));
}

const ofNameAndClub = (
  { supabase }: ProfileTierDeps,
  { givenName, familyName }: { givenName: string; familyName: string },
  clubId: string,
) =>
  supabase.service
    .from('global_persons')
    .select('id')
    .ilike('given_name', givenName)
    .ilike('family_name', familyName)
    .eq('club_id', clubId);

/** The read's one row, or null: nobody, or several, link nothing. */
async function onlyProfile(
  read: PromiseLike<{ data: unknown; error: { code?: string | null } | null }>,
): Promise<string | null> {
  const { data, error } = await read;
  if (error) throw databaseFailed('the read of global_persons', error);
  const rows = (data ?? []) as Array<{ id: string }>;
  return rows.length === 1 ? rows[0]!.id : null;
}
