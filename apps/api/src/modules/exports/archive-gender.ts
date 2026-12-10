/**
 * archive-gender.ts — the gender an archive made before migration 0305 carries (Call 50).
 *
 * Since 0305 `persons.gender_category` holds `woman`, `man` or `other`, or null, by its CHECK. An
 * older archive carries the free text the organiser typed ("F", "Homme", "Open"); restored whole,
 * its first such row would stop the restore at the CHECK. So each `persons` row with a gender takes
 * what `genderCategoryOf` reads in it, as 0305 mapped the live rows: a value of the list maps to
 * itself, a spelling to its value, and anything else to not said (null). A row without the key is
 * left as it is. The archive's claims are reset by the restore (`archive.tables.ts`), so a
 * restored entry never lends a profile's gender (ruling 1319).
 */
import { genderCategoryOf } from '../persons/gender-category';
import type { ArchiveTables } from './archive.types';

type Tables = Pick<ArchiveTables, 'persons'>;

/** `data`'s persons with each stored gender read as one of the three values, or null. */
export function withKnownGender(data: Tables): Tables {
  return {
    persons: data.persons.map((row) => {
      const gender = row['gender_category'];
      if (gender == null) return row;
      return { ...row, gender_category: genderCategoryOf(String(gender)) };
    }),
  };
}
