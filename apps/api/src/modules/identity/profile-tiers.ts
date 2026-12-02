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
import { sameName, type NameParts } from './same-name';

export interface ProfileTierDeps {
  supabase: SupabaseService;
}

/** A profile with its name: the caller links it only to a row of the same name. */
export type NamedProfile = { id: string } & NameParts;

/** Tier 1: the live profile that holds this HEMA Ratings number (one at most, 0299), or null. */
export async function holderOfHemaId(
  { supabase }: ProfileTierDeps,
  hemaRatingsId: string,
): Promise<NamedProfile | null> {
  const { data, error } = await applyReachable(
    supabase.service
      .from('global_persons')
      .select('id, given_name, family_name')
      .eq('hema_ratings_id', hemaRatingsId),
  ).maybeSingle();
  if (error) throw databaseFailed('the read of global_persons', error);
  const row = data as ProfileNameRow | null;
  return row && { id: row.id, givenName: row.given_name, familyName: row.family_name };
}

interface ProfileNameRow {
  id: string;
  given_name: string;
  family_name: string;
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
      ofNameAndClub(deps, name, clubId).eq('date_of_birth', dateOfBirth),
      name,
    );
    if (born) return born;
  }
  // Tier 3 — name + club (unique). See the class doc for the trade-off.
  return onlyProfile(ofNameAndClub(deps, name, clubId), name);
}

/**
 * The LIVE profiles of this Club whose name looks like the typed one: an erased profile keeps its
 * name and Club, and an entry of that name gets a visible profile of its own (ruling 1272). Whatever
 * the organiser typed is a pattern here: a `%`, a `_` and a `*` (which PostgREST writes as `%`, so it
 * cannot be escaped) bring back look-alikes, and `onlyProfile` keeps the same name only. A backslash is
 * escaped: alone at the end, the database refuses the read. No limit: it could cut the exact row off
 * behind them.
 */
const ofNameAndClub = (
  { supabase }: ProfileTierDeps,
  { givenName, familyName }: { givenName: string; familyName: string },
  clubId: string,
) =>
  applyReachable(
    supabase.service
      .from('global_persons')
      .select('id, given_name, family_name')
      .ilike('given_name', plainBackslash(givenName))
      .ilike('family_name', plainBackslash(familyName))
      .eq('club_id', clubId),
  );

const plainBackslash = (typed: string): string => typed.replace(/\\/g, '\\\\');

/** The read's one row of the same name, or null: nobody, or several, link nothing. */
async function onlyProfile(
  read: PromiseLike<{ data: unknown; error: { code?: string | null } | null }>,
  name: NameParts,
): Promise<string | null> {
  const { data, error } = await read;
  if (error) throw databaseFailed('the read of global_persons', error);
  const named = ((data ?? []) as ProfileNameRow[]).filter((row) =>
    sameName({ givenName: row.given_name, familyName: row.family_name }, name),
  );
  return named.length === 1 ? named[0]!.id : null;
}
