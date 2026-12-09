/**
 * The one owner of the spellings of a gender (slice 7b, Call 48): what a CSV cell, an older
 * archive or the old free text says, read as one of the three values. Exact after trim and lower
 * case: "male open" is no spelling of `man`, it is not understood. Migration 0305 holds the SQL
 * copy of these lists (`pg_temp.gender_category_of`), which mapped the free text stored before 7b;
 * `gender-spellings-sql-parity.test.ts` holds the two equal.
 */
import type { GenderCategory } from '@myclash/types/gender';

export const GENDER_SPELLINGS: Readonly<Record<GenderCategory, readonly string[]>> = {
  woman: [
    'f',
    'w',
    'female',
    'woman',
    'women',
    'femme',
    'femmes',
    'feminin',
    'féminin',
    'feminine',
    'féminine',
    'dame',
    'dames',
  ],
  man: ['m', 'h', 'male', 'man', 'men', 'homme', 'hommes', 'masculin', 'masculine'],
  other: ['other', 'autre', 'x', 'non-binary', 'non-binaire'],
};

const BY_SPELLING = new Map<string, GenderCategory>(
  (Object.entries(GENDER_SPELLINGS) as [GenderCategory, readonly string[]][]).flatMap(
    ([category, spellings]) => spellings.map((spelling) => [spelling, category] as const),
  ),
);

/** The value `text` spells, or null when no spelling matches (an empty text included). */
export function genderCategoryOf(text: string): GenderCategory | null {
  return BY_SPELLING.get(text.trim().toLowerCase()) ?? null;
}
