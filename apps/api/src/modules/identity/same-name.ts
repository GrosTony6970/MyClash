/**
 * same-name.ts: when two names are one name, for the profile resolver (operator ruling 211).
 * Pure: no I/O.
 */

/** The two halves of a person's name, as a roster row or a profile carries them. */
export interface NameParts {
  givenName: string | null | undefined;
  familyName: string | null | undefined;
}

/**
 * A name as one key, the same for every spelling `sameName` calls one name; null for no name. Its
 * words: lower case, no accents, cut on what is not a letter or a digit, sorted. For a caller that
 * asks of many names at once: a list of people against a whole roster.
 */
export function sameNameKey({ givenName, familyName }: NameParts): string | null {
  const words = `${givenName ?? ''} ${familyName ?? ''}`
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .sort();
  return words.join(' ') || null;
}

/**
 * The same name is the same WORDS, whatever their order, case, accents or punctuation (operator
 * ruling 211): `Léa Roux`, `ROUX Lea` and `Léa  Roux.` are one name; `Tom Roux` and `Léa
 * Roux-Martin` are others. No word at all is no name, and equals nothing.
 *
 * Exact words, not a similarity score: nobody confirms this match. The import's "is this the same
 * fighter?" suggestion is a score, because an organiser answers it
 * (`PersonsService.findGlobalPersonMatch`). The price is the one the operator accepted: a middle
 * name, an initial or `Strauß` for `Strauss` is another name, and gets another profile.
 */
export function sameName(a: NameParts, b: NameParts): boolean {
  const key = sameNameKey(a);
  return key !== null && key === sameNameKey(b);
}
