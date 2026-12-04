/**
 * Slice 3b — case-insensitive substring filter for the public participants
 * page. Matches against the display name + club name + club abbreviation.
 * Trims whitespace; empty queries return the full list.
 *
 * Kept dependency-free so the helper can be unit-tested in isolation.
 */

export interface ParticipantLike {
  /** Event-scoped persons.id for the profile link; null when the person has
   *  no event persons row (non-competing staff resolved from global_persons). */
  personId: string | null;
  /** Stable identity key (global_persons.id, or persons.id as fallback). */
  globalPersonId: string;
  displayName: string;
  clubName: string | null;
  clubAbbrev: string | null;
  isReferee: boolean;
  isInstructor: boolean;
  tournaments: Array<{
    id: string;
    slug: string;
    name: string;
    color: string | null;
    registrationState: 'active' | 'waitlist';
    waitlistPosition?: number | null;
    /** The team a member fights in (ruling 1246); null on a Registration's entry. */
    team: { name: string; slug: string } | null;
  }>;
}

export function filterParticipants<T extends ParticipantLike>(
  participants: T[],
  rawQuery: string,
): T[] {
  const needle = rawQuery.trim().toLowerCase();
  if (needle === '') return participants;
  return participants.filter((p) => {
    const haystack = [p.displayName, p.clubName, p.clubAbbrev]
      .filter((v): v is string => typeof v === 'string')
      .join(' ')
      .toLowerCase();
    return haystack.includes(needle);
  });
}
