/**
 * draft-name-walk.ts — takes an erased person out of the stored actions of a draft (ruling 1067). Pure:
 * no I/O. With an id, one walk serves every kind of action, wherever the object is. With no id, a name is
 * a person's only in the lists of `PEOPLE_WITH_NO_ID`: elsewhere it is a new Club's, a piste's, a Pool's, a
 * team's.
 *
 * A NEW KIND of action holds `personId` beside each person's name, and is served as it is. A list of people
 * with none must be named in `PEOPLE_WITH_NO_ID`, or an erased person's name stays in it.
 */
import { removedProfileCode } from '@myclash/types/removed-profile';
import { storedHemaRatingsId } from '../identity/hema-ratings-number';
import { sameNameKey } from '../identity/same-name';
import { isRecord } from '../organizer-ai-assistant/draft-report';

type Action = Record<string, unknown>;

/** Who is erased, as a draft may name them. */
export interface ErasedPerson {
  /** What stands in place of the name (`pseudonymFor`). */
  marker: string;
  /** Their roster rows, their profiles and their Registrations: a draft names people by any of them. */
  ids: ReadonlySet<string>;
  /** Their whole names, as `sameNameKey` folds them. */
  names: ReadonlySet<string>;
  /** Their HEMA Ratings ids, as a profile stores one (`storedHemaRatingsId`): a person to add has one. */
  hemaRatingsIds: ReadonlySet<unknown>;
  /** Ids a draft holds beside their name and nobody has any more (`idsBesideTheirName`). */
  goneIds: ReadonlySet<string>;
}

/**
 * The keys that say who an object is about. `personId` is a roster row in a draft of Registrations, a
 * profile in a referee draft; `userId` is a profile (`assign_referee`); an `entrantId` is a
 * Registration, or a team.
 */
const ID_KEYS = ['personId', 'userId', 'registrationId', 'entrantId'] as const;

/**
 * The lists of people a draft holds with no `personId`, by the kind of the action: somebody to add,
 * somebody skipped, an entry (it may be deleted since, and nothing says whose it was), who goes on in a
 * draw.
 */
const PEOPLE_WITH_NO_ID: ReadonlyMap<unknown, readonly string[]> = new Map([
  ['add_people', ['people', 'skipped']],
  ['register', ['skipped']],
  ['unregister', ['entrants']],
  ['draw_pool_round', ['goOn', 'goOnLower']],
]);

/** Those of one object; none when it is no action. The teams of a draw are not people. */
const peopleListsOf = ({ kind, entrantKind }: Action): readonly string[] =>
  entrantKind === 'team' ? [] : (PEOPLE_WITH_NO_ID.get(kind) ?? []);

/** What stands beside a name and describes the person. */
const BESIDE_THE_NAME: ReadonlySet<string> = new Set(['club', 'hemaRatingsId']);

/** The whole name an object holds; empty for none. */
function nameIn({ name, givenName, familyName }: Action): string {
  const parts = [givenName, familyName].filter((part) => typeof part === 'string');
  return parts.length > 0 ? parts.join(' ') : typeof name === 'string' ? name : '';
}

/** That name as `sameNameKey` folds it; null for none. */
export const nameKeyIn = (node: Action): string | null =>
  sameNameKey({ givenName: nameIn(node), familyName: null });

const holdsTheirId = (node: Action, { ids }: ErasedPerson): boolean =>
  ID_KEYS.map((key) => node[key]).some((id) => typeof id === 'string' && ids.has(id.toLowerCase()));

/** Has it their whole name, or their HEMA Ratings id (a name typed wrong, and corrected since)? */
function looksLikeThem(node: Action, { names, hemaRatingsIds }: ErasedPerson): boolean {
  const key = nameKeyIn(node);
  // A draft holds the number as it was typed: "0990001" is 990001.
  const typed = node['hemaRatingsId'];
  const number = typeof typed === 'string' ? storedHemaRatingsId(typed) : null;
  // A sheet writes 0 for "none": it is nobody's number, whoever else has it.
  const isTheirs = number !== null && number !== '0' && hemaRatingsIds.has(number);
  return (key !== null && names.has(key)) || isTheirs;
}

/**
 * Is this object about them? By an id when it holds one of theirs. By `looksLikeThem` when it is `listed`
 * (`PEOPLE_WITH_NO_ID`), or when nobody has its `personId` any more: an organiser deleted their Person
 * and added them again. A namesake there goes too, which is accepted; a name left behind is not. Another
 * `personId` somebody has is somebody else.
 */
function isAbout(node: Action, listed: boolean, person: ErasedPerson): boolean {
  if (holdsTheirId(node, person)) return true;
  const { personId } = node;
  const isNobodys =
    typeof personId === 'string' ? person.goneIds.has(personId.toLowerCase()) : listed;
  return isNobodys && looksLikeThem(node, person);
}

/** Every object of the actions, at any depth. */
function objectsIn(node: unknown): Action[] {
  if (Array.isArray(node)) return node.flatMap(objectsIn);
  return isRecord(node) ? [node, ...Object.values(node).flatMap(objectsIn)] : [];
}

/** Each `personId` beside their name that is not theirs: a namesake's, or that of a deleted Person. */
export const idsBesideTheirName = (actions: unknown, person: ErasedPerson): string[] =>
  objectsIn(actions).flatMap((node) => {
    const { personId } = node;
    if (typeof personId !== 'string' || holdsTheirId(node, person)) return [];
    return looksLikeThem(node, person) ? [personId.toLowerCase()] : [];
  });

/** Every name the actions give them beside an id of theirs. An action's own `name` is its Tournament's. */
export const namesBesideTheirIds = (actions: unknown, person: ErasedPerson): string[] =>
  objectsIn(actions)
    .filter((node) => !('kind' in node) && holdsTheirId(node, person))
    .map(nameIn);

/** The object with the marker for its name, and no club or HEMA Ratings id. Marked already: as it is. */
export function unnamed(node: Action, marker: string): Action {
  const written = (value: unknown, text: string) =>
    typeof value === 'string' && removedProfileCode(value) === null ? text : value;
  return Object.fromEntries(
    Object.entries(node)
      .filter(([key]) => !BESIDE_THE_NAME.has(key))
      .map(([key, value]) => {
        if (key === 'name' || key === 'givenName') return [key, written(value, marker)];
        return [key, key === 'familyName' ? '' : value];
      }),
  );
}

/** The actions without them, and whether any action is about them at all. */
export function withoutPerson(
  actions: unknown,
  person: ErasedPerson,
): { actions: unknown; isNamed: boolean } {
  let isNamed = false;
  const walk = (node: unknown, listed: boolean): unknown => {
    if (Array.isArray(node)) return node.map((entry) => walk(entry, listed));
    if (!isRecord(node)) return node;
    const lists = peopleListsOf(node);
    const inside = Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, walk(value, lists.includes(key))]),
    );
    if (!isAbout(node, listed, person)) return inside;
    isNamed = true;
    // An action that is about one person by an id keeps its own name: a Tournament's.
    return 'kind' in node ? inside : unnamed(inside, person.marker);
  };
  return { actions: walk(actions, false), isNamed };
}
