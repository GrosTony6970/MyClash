/**
 * A web address name (a slug): lowercase letters a to z, digits and hyphens. One owner of how a
 * name becomes one, for every form that suggests one and for the API's patterns (finding E5: the
 * Workshop form had a ninth private copy, and it dropped "É" instead of keeping "e").
 */

/** What a slug may hold. The API's create and update schemas refuse anything else. */
export const SLUG_PATTERN = /^[a-z0-9-]+$/;

/** Letters that Unicode does not split into a plain letter and an accent mark. */
const SPELLED_OUT: Readonly<Record<string, string>> = {
  œ: 'oe',
  æ: 'ae',
  ø: 'o',
  ł: 'l',
  ß: 'ss',
};

/**
 * Lowercase `text` with œ æ ø ł ß spelled out (oe ae o l ss): the letters an accent strip leaves as
 * they are. The one table of them: slugs, the web apps' search fold, and the API's name fold.
 */
export function spellOutLetters(text: string): string {
  // The class holds exactly the table's keys, so every match has its spelling.
  return text.replace(/[œæøłß]/g, (letter) => SPELLED_OUT[letter]!);
}

/**
 * `text` in slug characters, as it is typed: lowercase, accents dropped ("é" is "e"), œ æ ø ł ß
 * spelled out, and every run of other characters one hyphen. Both ends are left as they are: a
 * form that filters a slug box as it is typed keeps "sabre-", which is "sabre-open" half typed.
 */
export function slugCharacters(text: string): string {
  return spellOutLetters(
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, ''),
  ).replace(/[^a-z0-9]+/g, '-');
}

/** `slug` without a hyphen at either end. */
export const trimSlugHyphens = (slug: string): string => slug.replace(/^-+|-+$/g, '');

/**
 * The slug made from a name: `slugCharacters`, no hyphen at either end, cut at `max` (and a hyphen
 * the cut left at the end trimmed too). A name with no letter or digit gives `''`: the caller asks
 * for a slug, or puts its own word in its place.
 */
export function slugFromName(name: string, max = Number.POSITIVE_INFINITY): string {
  return trimSlugHyphens(trimSlugHyphens(slugCharacters(name)).slice(0, max));
}
