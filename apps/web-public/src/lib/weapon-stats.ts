/**
 * Shared weapon-name normalization + medal helpers used by every fighter-stats
 * surface: the /me/profile FighterStatsCard, the shared FighterStatsPanel (public
 * fighter page + group member cards). Framework-free so both server and client
 * modules can import it — the single source of truth for weapon keying.
 */

export type TFn = (key: string, values?: Record<string, string | number>) => string;

/** Per-scope combat stats (overall or one weapon), as returned by the API's
 *  buildFighterCareer().finalizeStats — see apps/api fighter-career.ts. */
export interface WeaponStat {
  weapon?: string;
  matches: number;
  wins: number;
  losses: number;
  winLossRatio: number | null;
  doubleHits: number;
  exchanges: number;
  doubleHitPercentage: number;
}

/** A manually imported podium from a tournament not run in the app. */
export interface FighterMedal {
  competition: string;
  year: number;
  rank: number;
  weapon: string;
}

/** A fighter's final placement in one completed in-app tournament (server-computed
 *  via the shared computeFinalRanking). Note the field is `place`, not `rank`. */
export interface FighterPlacement {
  tournamentId: string;
  tournamentName: string;
  tournamentSlug: string;
  eventName: string;
  eventSlug: string;
  weapon: string | null;
  date: string | null;
  place: number | null;
  resultKind: string | null;
  totalRanked: number | null;
}

/** Weapon-name tokens: accent-folded, lowercased, split on
 *  non-alphanumerics, with the connector word "and" dropped so "Rapier &
 *  Dagger" and "Rapier and Dagger" tokenize identically. */
function weaponTokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .split(/[^a-z0-9]+/)
      .filter((token) => token && token !== 'and'),
  );
}

/** A normalized dedup key for a weapon name (sorted tokens), so tournament
 *  free-text and controlled catalog names collapse: "Longsword" ≡ "longsword". */
export function weaponKey(value: string): string {
  return [...weaponTokens(value)].sort().join(' ');
}

/** A HEMA Ratings row; `weapon` is HEMA Ratings' name for it ("Single Rapier"). */
export interface HemaRating {
  weapon: string;
  rank: number | null;
  weightedRating: number;
}

/** A Fighter's HEMA Ratings, as the API gives them. */
export interface HemaRatings {
  /** Outbound link to the fighter's hemaratings.com profile. */
  detailsUrl?: string;
  ratings: HemaRating[];
  /** One per weapon, under the name MyClash gives the weapon: the API picks it, as for a draw. */
  byWeapon: Array<{ weapon: string; rating: HemaRating }>;
}

/** The rating to show under a weapon tab (`weaponKey`), or null when there is none. A Tournament's
 *  weapon may be written as HEMA Ratings writes it, so the tab may have either name. */
export function hemaRatingOfTab(tab: string, hema: HemaRatings | null | undefined) {
  const named = (name: (one: HemaRatings['byWeapon'][number]) => string) =>
    hema?.byWeapon.find((one) => weaponKey(name(one)) === tab)?.rating;
  return named((one) => one.weapon) ?? named((one) => one.rating.weapon) ?? null;
}

/** Zeroed combat stats for a weapon with no in-app matches (e.g. one the fighter
 *  only has imported medals for, or only selected in their profile). */
export const ZERO_WEAPON_STAT: WeaponStat = {
  matches: 0,
  wins: 0,
  losses: 0,
  winLossRatio: null,
  doubleHits: 0,
  exchanges: 0,
  doubleHitPercentage: 0,
};

/** Medal glyph for a podium finish; empty for everyone else. */
export function medalGlyph(place: number | null): string {
  if (place === 1) return '🥇';
  if (place === 2) return '🥈';
  if (place === 3) return '🥉';
  return '';
}

/** Headline for a placement: a medal word for the podium, otherwise `#N`. */
export function placeHeadline(place: number | null, t: TFn): string {
  if (place === 1) return t('publicApp.fighterProfile.resultChampion');
  if (place === 2) return t('publicApp.fighterProfile.resultRunnerUp');
  if (place === 3) return t('publicApp.fighterProfile.resultThird');
  return place != null ? `#${place}` : '—';
}
