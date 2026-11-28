import type { Person } from '@myclash/types';
import { fuzzyMatch } from '@myclash/ui';

/**
 * The search over an Event's people, for a screen that picks one of them: a Workshop session's
 * roster (operator ruling 535), a team's members (slice 1c-2a, call 16). One owner: every picker
 * of the Event's people searches here.
 */

/**
 * One of the Event's people, as `GET events/:eventId/persons` lists them: the API's `Person`.
 * `globalPersonId` is their MyClash profile; null for none, so referee rule 8 cannot see them
 * (ADR-016).
 */
export type EventPerson = Pick<
  Person,
  'id' | 'givenName' | 'familyName' | 'clubLabel' | 'globalPersonId'
>;

/** At most this many people are offered under the search field. */
export const MAX_CANDIDATES = 8;

export const personName = (p: Pick<EventPerson, 'givenName' | 'familyName'>) =>
  `${p.givenName} ${p.familyName}`;

/**
 * The people offered for `query`: case and accents ignored, given and family name in any order.
 * Nobody for an empty query. `onRoster` holds the ids of the people already there (a Workshop
 * session's roster rows, in any state: a refused person is refused by the server anyway): never a
 * linked profile's id.
 */
export function rosterAddCandidates(
  people: readonly EventPerson[],
  onRoster: ReadonlySet<string>,
  query: string,
): EventPerson[] {
  if (!query.trim()) return [];
  return people
    .filter((p) => !onRoster.has(p.id) && fuzzyMatch(query, personName(p)))
    .slice(0, MAX_CANDIDATES);
}
