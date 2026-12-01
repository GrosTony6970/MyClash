/** A roster row as the API answers it, whole. */
export const PERSON_SELECT = '*, clubs ( name )';

/**
 * The same row with no contact field, for a caller who may not read them (`mayReadContactFields`,
 * ruling 1259). A list of what is read, so a new column of `persons` stays out until it is named.
 */
export const PERSON_SELECT_WITHOUT_CONTACT =
  'id, event_id, given_name, family_name, club_id, hema_ratings_id, claim_status, claimed_by_user_id, global_person_id, created_by_user_id, created_at, updated_at, clubs ( name )';
