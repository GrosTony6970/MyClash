/**
 * draft-name-walk.ts — takes an erased person out of the stored actions of a draft (ruling 1067). Pure:
 * no I/O. One walk for every kind of action, a kind made later too: it asks what an object holds, never
 * which kind it is in.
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
 * Is this object about them? By an id when it holds one of theirs. By the whole name when it holds no
 * `personId` (a person to add, somebody skipped, an entry deleted since): a namesake there goes too,
 * which is accepted; a name left behind is not. An object with another `personId` is somebody else. The
 * `name` of an action itself (it has a `kind`) is its Tournament's.
 */
function isAbout(node: Action, { ids, names }: ErasedPerson): boolean {
  const held = ID_KEYS.map((key) => node[key]);
  if (held.some((id) => typeof id === 'string' && ids.has(id.toLowerCase()))) return true;
  if (typeof node['personId'] === 'string' || 'kind' in node) return false;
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
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!isRecord(node)) return node;
    const inside = Object.fromEntries(
      Object.entries(node).map(([key, value]) => [key, walk(value)]),
    );
    if (!isAbout(node, person)) return inside;
    isNamed = true;
    // An action that is about one person by an id keeps its own name: a Tournament's.
    return 'kind' in node ? inside : unnamed(inside, person.marker);
  };
  return { actions: walk(actions), isNamed };
}
