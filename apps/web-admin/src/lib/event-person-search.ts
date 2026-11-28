import { fuzzyMatch } from '@myclash/ui';

/**
 * The search over an Event's people, for a screen that picks one of them: a Workshop session's
 * roster (operator ruling 535). One owner: every picker of the Event's people searches here.
 */

/** One of the Event's people, as `GET events/:eventId/persons` lists them. */
export interface EventPerson {
  id: string;
  givenName: string;
  familyName: string;
  clubLabel: string | null;
}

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
