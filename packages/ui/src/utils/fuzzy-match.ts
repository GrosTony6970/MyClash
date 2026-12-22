/**
 * Token-substring matcher used by the admin list pages for live filtering.
 *
 * Approach:
 *   • Fold both sides with `normalizeForSearch` so "Lyon" matches "lyón",
 *     "AMHE" matches "amhe", "Søren" matches "Soren" and "Kjær" "kjaer".
 *   • Split the query on whitespace into tokens; every token must appear as
 *     a substring of the haystack. Token order doesn't matter — "lyon amhe"
 *     matches "AMHE Lyon".
 *   • Empty query → match everything.
 */

import { spellOutLetters } from '@myclash/types';

/**
 * The one search fold of the web apps: accents off, lower case, and the letters an accent strip
 * leaves as they are spelled out by the slug's table (`spellOutLetters`: œ æ ø ł ß).
 */
export function normalizeForSearch(value: string): string {
  return spellOutLetters(value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase());
}

export function fuzzyMatch(query: string, haystack: string): boolean {
  const normalizedQuery = normalizeForSearch(query).trim();
  if (!normalizedQuery) return true;
  const normalizedHaystack = normalizeForSearch(haystack);
  const tokens = normalizedQuery.split(/\s+/u);
  return tokens.every((token) => normalizedHaystack.includes(token));
}
