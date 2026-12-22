/**
 * A medal MyClash reads on the Fighter's own HEMA Ratings page. It is an offer: nothing is stored
 * until the Fighter picks it and saves their profile.
 */
export interface MedalProposal {
  /** Tells one line of the list from another. Never a link: the page gives some events no number. */
  key: string;
  /** The event's name, cut to what a medal can hold. */
  competition: string;
  year: number;
  rank: 1 | 2 | 3;
  /** The catalogue's name, or null when no weapon is linked to the Division. */
  weapon: string | null;
  /** As written on the page. */
  division: string;
  /** The bout the medal is read from, as written on the page. */
  stage: string;
  outcome: 'WIN' | 'LOSS';
  /** False: the Fighter must check it, and it is never ticked for them. */
  sure: boolean;
  /** An Event of theirs in MyClash has this name and year, so the medal may be there already. */
  mayCountFromMyClash: boolean;
}

/**
 * The profile holds no HEMA Ratings number, or one that is not digits. The `code` of the 409 the API
 * answers to a Fighter who asks for their medals.
 */
export const HEMA_RATINGS_ID_MISSING_CODE = 'hema_ratings_id_missing';

/**
 * HEMA Ratings has no page for the number on the profile. The `code` of the 409 the API answers then:
 * a number to correct, not a fault, so it is not a 5xx and nothing reports it.
 */
export const HEMA_RATINGS_NO_PAGE_CODE = 'hema_ratings_no_page';

/**
 * A super admin has HEMA Ratings switched off (`disable_hema_sync`). The `code` of the 503 the API
 * answers then: an answer made on purpose, never reported as a fault (operator ruling 340).
 */
export const HEMA_RATINGS_OFF_CODE = 'hema_ratings_off';

/**
 * The page was downloaded, and MyClash could not read it. The `code` of the 503 the API answers then.
 * It is a fault, and reported as one: the page has a shape our reader does not know.
 */
export const HEMA_RATINGS_UNREADABLE_CODE = 'hema_ratings_unreadable';
