/**
 * Pure HEMA-rating selection helpers, extracted so they can be unit-tested
 * without the snapshot/DB. Used by HemaRatingsService to resolve a fighter's
 * rating for a specific weapon — by linked id, or by name when no id is linked.
 */

import type { WeaponNames } from './weapon-names';

export interface WeaponRating {
  weightedRating: number;
  rank: number | null;
}

/** People's ratings for one weapon: by HEMA Ratings id, and by `normalizePersonName`. */
export interface WeaponRatings {
  byId: Map<string, WeaponRating>;
  byName: Map<string, WeaponRating>;
}

export interface RatingRow {
  weapon: string;
  category?: string;
  rank: number | null;
  weightedRating: number;
  lastCompeted: string | null;
}

export interface SnapshotFighter {
  id: string | number | null;
  name: string;
  club?: string | null;
  ratings?: RatingRow[] | null;
}

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

const MONTHS_A_RATING_COUNTS = 24;

/**
 * Has the Fighter competed in the last two years? HEMA Ratings gives a month, stored as its first
 * day, so months are compared, not days: a rating of December 2024 counts to the end of December
 * 2026 (ruling 1510).
 */
function stillCounts(row: RatingRow, now: Date): boolean {
  const at = new Date(row.lastCompeted ?? Number.NaN);
  const months =
    (now.getUTCFullYear() - at.getUTCFullYear()) * 12 + now.getUTCMonth() - at.getUTCMonth();
  return months <= MONTHS_A_RATING_COUNTS;
}

/**
 * Is the row's category open to everyone ("Mixed & Men's Steel Longsword")? Told by what it is, not
 * by what it is not: a wording we have never seen then comes after the mixed one. A bracket at the
 * end ("(Adult Open)") says nothing of the category.
 */
const isMixed = ({ category = '' }: RatingRow) =>
  /\b(?:mixed|open)\b/i.test(category.replace(/\([^()]*\)$/, '')) && !/\bwomen/i.test(category);

/** The rows headed by one of `names`, the best first: mixed before women's, then the newest. */
function rowsOfWeapon<T extends RatingRow>(rows: readonly T[], names: readonly string[]): T[] {
  const targets = new Set(names.map(normalizeToken));
  const competed = (r: RatingRow) => Date.parse(r.lastCompeted ?? '') || 0;
  return rows
    .filter((r) => targets.has(normalizeToken(r.weapon)))
    .sort((a, b) => Number(isMixed(b)) - Number(isMixed(a)) || competed(b) - competed(a));
}

/**
 * Best rating from a fighter's rows headed by one of a weapon's `names` (`ratingNamesOf`):
 * weapon-token match, still counting (`stillCounts`). A mixed one comes before a women's one,
 * whatever their dates (ruling 1508), then the newest `lastCompeted`. Returns null when nothing
 * qualifies.
 */
export function pickWeaponRating(
  rows: RatingRow[],
  names: readonly string[],
  now: Date,
): WeaponRating | null {
  const best = rowsOfWeapon(rows, names).find((r) => stillCounts(r, now));
  return best ? { weightedRating: best.weightedRating, rank: best.rank ?? null } : null;
}

/**
 * A profile's ratings, one per weapon, under the catalogue's name of it ("Rapier" for a row headed
 * "Single Rapier"), or under the row's own heading when no weapon is linked to it. It is the rating
 * a draw reads (`pickWeaponRating`); a profile still shows one too old for a draw when there is no
 * other.
 */
export function ratingsByWeapon<T extends RatingRow>(
  rows: readonly T[],
  catalog: readonly WeaponNames[],
  now: Date,
): Array<{ weapon: string; rating: T }> {
  const weapons = new Map<string, readonly string[]>();
  for (const { weapon } of rows) {
    const heading = normalizeToken(weapon);
    const known = catalog.find((one) =>
      [one.name, ...one.hemaNames].some((name) => normalizeToken(name) === heading),
    );
    weapons.set(known?.name ?? weapon, known ? [known.name, ...known.hemaNames] : [weapon]);
  }
  return [...weapons].flatMap(([weapon, names]) => {
    const mine = rowsOfWeapon(rows, names);
    const rating = mine.find((r) => stillCounts(r, now)) ?? mine[0];
    return rating ? [{ weapon, rating }] : [];
  });
}

/**
 * Accent-fold + lowercase + punctuation-to-space, then sort the name tokens so
 * "Given Family" and "Family Given" normalize identically. Used to match a
 * participant's display name to a HEMA Ratings fighter when no id is linked.
 */
export function normalizePersonName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .sort()
    .join(' ');
}

/**
 * The snapshot's fighters who have one of `names`, by normalized name. A name shared by 2+ fighters
 * finds nobody, whatever they are rated in: no rating rather than a wrong one.
 */
export function fightersByName<T extends SnapshotFighter>(
  fighters: readonly T[],
  names: readonly string[],
): Map<string, T> {
  const wanted = new Set(names.map(normalizePersonName).filter(Boolean));
  const found = new Map<string, T>();
  if (wanted.size === 0) return found;

  const shared = new Set<string>();
  for (const fighter of fighters) {
    const key = normalizePersonName(fighter.name ?? '');
    if (!wanted.has(key)) continue;
    if (found.has(key)) shared.add(key);
    found.set(key, fighter);
  }
  for (const key of shared) found.delete(key);
  return found;
}
