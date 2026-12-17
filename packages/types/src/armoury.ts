/**
 * A team Tournament's Armoury (rulings 1406, 1419; armoury spec, calls 11-12): the stock of weapons
 * its Fighters roll for before a Match, as `tournaments.armoury` stores it: an ordered list of
 * (name, count), null when the Tournament has no Armoury. Names and counts only: no formula, no
 * face table (hard rule 5).
 *
 * The one reader of the stock and of its limits: the API (save) and the Team rules tab read it
 * here. A subpath, not the root barrel; it imports nothing, so it ships to pages.
 */

/** At most 20 weapon types per Armoury (call 12). */
export const ARMOURY_TYPES_MAX = 20;
/** 1 to 99 weapons of each type (call 12). */
export const ARMOURY_COUNT_MAX = 99;
/** A name of 1 to 60 characters (call 12). */
export const ARMOURY_NAME_MAX = 60;

export interface ArmouryWeapon {
  name: string;
  count: number;
}

const countFits = (count: unknown): count is number =>
  typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= ARMOURY_COUNT_MAX;

/**
 * Total reader of `tournaments.armoury`: null = no Armoury; never throws. Not an array is null. An
 * entry with no name (after a trim) or no whole count of 1 to 99 is dropped; every name is
 * trimmed.
 */
export function armouryOf(raw: unknown): ArmouryWeapon[] | null {
  if (!Array.isArray(raw)) return null;
  const list: ArmouryWeapon[] = [];
  for (const entry of raw as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { name, count } = entry as { name?: unknown; count?: unknown };
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (trimmed === '' || !countFits(count)) continue;
    list.push({ name: trimmed, count });
  }
  return list;
}

/** A name as stored: trimmed, inner spaces collapsed to one. */
export function armouryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/**
 * The key two names are compared by: `armouryName`, lower case. No database function compares
 * names yet; the roll's function (the call's slice) must use this rule, and a test must pin the
 * two together (SQL's `btrim` takes spaces only, where `trim()` and `\s` take tabs too).
 */
export function armouryKey(name: string): string {
  return armouryName(name).toLowerCase();
}

export type ArmouryRefusalCode =
  | 'armoury_empty'
  | 'armoury_too_many_types'
  | 'armoury_name'
  | 'armoury_count'
  | 'armoury_duplicate';

/**
 * The first fault of a list a screen or the API is about to save; null when it fits. An empty
 * list is refused: "no Armoury" is null, and an empty stock would make a die of no face.
 */
export function armouryRefusal(
  list: readonly ArmouryWeapon[],
): { code: ArmouryRefusalCode; index: number } | null {
  if (list.length === 0) return { code: 'armoury_empty', index: 0 };
  if (list.length > ARMOURY_TYPES_MAX) {
    return { code: 'armoury_too_many_types', index: ARMOURY_TYPES_MAX };
  }
  const seen = new Set<string>();
  for (const [index, { name, count }] of list.entries()) {
    const trimmed = name.trim();
    if (trimmed === '' || trimmed.length > ARMOURY_NAME_MAX) return { code: 'armoury_name', index };
    if (!countFits(count)) return { code: 'armoury_count', index };
    const key = armouryKey(name);
    if (seen.has(key)) return { code: 'armoury_duplicate', index };
    seen.add(key);
  }
  return null;
}
