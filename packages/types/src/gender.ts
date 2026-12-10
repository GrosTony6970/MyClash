/**
 * The gender of a Person (slice 7b, ruling 1224; Call 47): one of three values, or not said
 * (null). The women rule counts `woman`; `other` is known and counts for no side; null is
 * unknown, "Missing data". Stored as the code word in `persons.gender_category` and
 * `global_persons.gender_category` (their CHECKs, migration 0305); a screen words it (ruling 1325).
 * A subpath, not the root barrel: the API's DTOs and the screens that need it import it here.
 */
export const GENDER_CATEGORIES = ['woman', 'man', 'other'] as const;

export type GenderCategory = (typeof GENDER_CATEGORIES)[number];
