import { BadRequestException } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';

/**
 * Minimal structural view of the Supabase service client used to read the
 * weapon catalog. `from` returns `unknown` ON PURPOSE: structurally matching the
 * full supabase-js `from()` return type against a nested interface makes TS
 * recurse deep enough to throw TS2589 ("excessively deep") at unrelated call
 * sites. Widening to `unknown` keeps `this.supabase.service` trivially
 * assignable from any module; we cast the builder to the shape we need inside.
 */
export interface CatalogWeaponClient {
  from: (table: string) => unknown;
}

interface CatalogWeaponQuery {
  select: (columns?: string) => {
    eq: (
      column: string,
      value: unknown,
    ) => PromiseLike<{
      data: Array<{ name: string }> | null;
      error: { code?: string | null } | null;
    }>;
  };
}

/**
 * Resolve a submitted weapon string to its canonical active-catalog name, or
 * throw `BadRequestException` if it isn't an active `weapon_catalog` entry.
 *
 * Matches by NAME (case-insensitive, trimmed) — not slug — because the
 * tournament/workshop pickers submit an exact catalog name and renamed
 * entries keep a non-matching slug (e.g. 'Sword & Buckler' → slug
 * 'sword-and-buckler'). Returns the catalog's canonical casing so storage is
 * consistent. Never creates rows; nothing outside the super admins' weapons
 * page does (ruling 695).
 */
export async function resolveCatalogWeapon(
  client: CatalogWeaponClient,
  name: string,
): Promise<string> {
  const match = await catalogWeaponName(client, name);
  if (match === null) {
    throw new BadRequestException(`Weapon "${name}" is not an active catalog entry`);
  }
  return match;
}

/**
 * The same match as `resolveCatalogWeapon`, answering null for a name the catalogue does not
 * hold: for a caller that refuses in its own words (Claude's draft of a Tournament). A failed
 * read still throws.
 */
export async function catalogWeaponName(
  client: CatalogWeaponClient,
  name: string,
): Promise<string | null> {
  const wanted = name.trim().toLowerCase();
  const { data, error } = await (client.from('weapon_catalog') as CatalogWeaponQuery)
    .select('name')
    .eq('active', true);
  if (error) throw databaseFailed('the read of weapon_catalog', error);
  const match = (data ?? []).find((w) => w.name.trim().toLowerCase() === wanted);
  return match?.name ?? null;
}
