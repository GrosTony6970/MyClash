/**
 * Pure HEMA-rating selection helpers, extracted so they can be unit-tested
 * without the snapshot/DB. Used by HemaRatingsService to resolve a fighter's
 * rating for a specific weapon — by linked id, or by name when no id is linked.
 */

export interface WeaponRating {
  weightedRating: number;
  rank: number | null;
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
  if (rows.length === 0) return null;
  const targets = new Set(names.map(normalizeToken));
  const [best] = rows
    .filter((r) => targets.has(normalizeToken(r.weapon)) && stillCounts(r, now))
    .sort(
      (a, b) =>
        Number(isMixed(b)) - Number(isMixed(a)) ||
        Date.parse(b.lastCompeted!) - Date.parse(a.lastCompeted!),
    );
  return best ? { weightedRating: best.weightedRating, rank: best.rank ?? null } : null;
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
 * Normalized-name → WeaponRating index for one weapon, by its `names`. A normalized name shared
 * by 2+ fighters is excluded (ambiguous → no rating rather than a wrong one),
 * as are fighters with no qualifying rating for the weapon.
 */
export function buildNameRatingIndex(
  fighters: SnapshotFighter[],
  names: readonly string[],
  now: Date,
): Map<string, WeaponRating> {
  const index = new Map<string, WeaponRating>();
  const ambiguous = new Set<string>();

  for (const fighter of fighters) {
    if (!fighter.name) continue;
    const rating = pickWeaponRating(fighter.ratings ?? [], names, now);
    if (!rating) continue;
    const key = normalizePersonName(fighter.name);
    if (!key || ambiguous.has(key)) continue;
    if (index.has(key)) {
      index.delete(key);
      ambiguous.add(key);
      continue;
    }
    index.set(key, rating);
  }

  return index;
}
