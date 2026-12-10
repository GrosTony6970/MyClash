import type { GenderCategory } from '@myclash/types/gender';

/**
 * The words of a Person's gender on web-admin (slice 7b, ruling 1325): one i18n key per stored
 * value, and one for "not said" (null). A screen never prints the stored code word. Literal keys,
 * so the i18n sweep reads them. The one owner of these words on web-admin.
 */
export const GENDER_WORD: Record<GenderCategory, string> = {
  woman: 'admin.orgPersons.genderWoman',
  man: 'admin.orgPersons.genderMan',
  other: 'admin.orgPersons.genderOther',
};

export const NOT_SAID = 'admin.orgPersons.genderNotSaid';
