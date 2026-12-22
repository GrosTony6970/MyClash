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

/** The whole name an object holds, folded; null for none. */
function nameKeyIn({ name, givenName, familyName }: Action): string | null {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  return text(givenName) !== null || text(familyName) !== null
    ? sameNameKey({ givenName: text(givenName), familyName: text(familyName) })
    : sameNameKey({ givenName: text(name), familyName: null });
}

/**
 * Is this object about them? By an id when it holds one of theirs. By the whole name when it is `listed`
 * (`PEOPLE_WITH_NO_ID`): a namesake there goes too, which is accepted; a name left behind is not.
 */
function isAbout(node: Action, listed: boolean, { ids, names }: ErasedPerson): boolean {
  const held = ID_KEYS.map((key) => node[key]);
  if (held.some((id) => typeof id === 'string' && ids.has(id.toLowerCase()))) return true;
  if (!listed) return false;
  const key = nameKeyIn(node);
  return key !== null && names.has(key);
}

/** The object with the marker for its name, and no club or HEMA Ratings id. Marked already: as it is. */
function unnamed(node: Action, marker: string): Action {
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
