import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { fold } from '../../common/fold';

/**
 * The link between a MyClash weapon and the names HEMA Ratings writes it by: the heading of a rating
 * row ("Sword and Buckler") and the Division of a bout ("Mixed Steel Single Sidesword (Adult Open)").
 * A super admin edits the names (`weapons-admin.service.ts`).
 */
export interface WeaponNames {
  /** The catalogue's name. */
  name: string;
  /** Every HEMA Ratings spelling of it; empty when nobody linked one. */
  hemaNames: readonly string[];
}

/**
 * The whole catalogue, deactivated weapons included: an old Tournament keeps its weapon. A failed
 * read throws (`databaseFailed`).
 */
export async function readWeaponNames(client: SupabaseClient): Promise<WeaponNames[]> {
  const { data, error } = await client.from('weapon_catalog').select('name, hema_ratings_names');
  if (error) throw databaseFailed('the read of weapon_catalog', error);
  return ((data ?? []) as { name: string; hema_ratings_names: string[] }[]).map((row) => ({
    name: row.name,
    hemaNames: row.hema_ratings_names,
  }));
}

/** Case and accents folded, spaces collapsed, a curly apostrophe read as a straight one. */
const comparable = (text: string) => fold(text).replace(/’/g, "'").replace(/\s+/g, ' ').trim();

/**
 * What makes two texts one spelling of a weapon: case, accents, spaces and punctuation left out. The
 * super admin's save keeps a spelling on one weapon by it, and `ratingNamesOf` finds the weapon by it.
 * A rating row's heading has a key of its own (`pickWeaponRating`), the same for the letters a to z
 * and the digits: it drops every other letter, where this one spells out œ or ß and keeps the rest.
 */
export const weaponNameKey = (name: string) => fold(name).replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * The names a rating row of `weapon` may be headed by: the weapon's own first, then its links. A
 * Tournament holds its weapon as free text: one the catalogue does not hold gives its own name alone.
 */
export function ratingNamesOf(catalog: readonly WeaponNames[], weapon: string): string[] {
  const wanted = weaponNameKey(weapon);
  const known = catalog.find((one) => weaponNameKey(one.name) === wanted);
  return known ? [known.name, ...known.hemaNames] : [weapon];
}

/** Who the Division is for and what its swords are made of: never part of the weapon's name. */
const NOT_THE_WEAPON =
  /\b(?:mixed & men's|mixed|women's|men's|steel|synthetic|nylon|any material)\b/g;
const TRAILING_BRACKET = /\([^()]*\)$/;

/**
 * The catalogue name of the weapon a HEMA Ratings Division is about, or null when none is linked.
 * Whole names are compared, never parts: a "Rondell Dagger" is not a Dagger.
 */
export function weaponOfDivision(catalog: readonly WeaponNames[], division: string): string | null {
  const wanted = comparable(
    comparable(division).replace(TRAILING_BRACKET, '').replace(NOT_THE_WEAPON, ' '),
  );
  const known = catalog.find((one) =>
    [one.name, ...one.hemaNames].some((name) => comparable(name) === wanted),
  );
  return known?.name ?? null;
}
