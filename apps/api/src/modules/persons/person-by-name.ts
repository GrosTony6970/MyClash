/**
 * person-by-name.ts — an Event's people by name, the one owner of how Claude's tools find somebody
 * on a roster (slice S6, ruling 1061.5; the model is `lices/lice-by-name.ts`). Marie says "register
 * Jean Martin". A name is matched whole, never as a part of another: in a list of 24 nobody sees that
 * "Jean Martin" became "Jean Martin-Dupont". Two names are one name by `sameNameKey`, whatever their
 * order, case, accents and spaces.
 *
 * A club tells two people of one name apart. It is compared whole too (`clubNameKey`), with the club
 * as the words show it: "no club" is the one who has none. Two of one name in one club cannot be told
 * apart from here, so the person does it in MyClash.
 *
 * Every problem of a list is said at once, by kind, so that one corrected list is enough. The person's
 * own text is echoed only when it holds no id and no at sign; else by its place in the list.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { plainText } from '../../common/plain-text';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { sameNameKey } from '../identity/same-name';
import { clubNameKey, clubOrNone } from './club-by-name';

/** Somebody on an Event's roster, by name and club. No address and no birth date is read. */
export type EventPerson = {
  id: string;
  given_name: string;
  family_name: string;
  clubs: { name: string } | null;
};

/** The Event's roster, whole, page after page by id. A failed page throws, never a shorter list. */
export async function readEventPeople(db: SupabaseClient, eventId: string): Promise<EventPerson[]> {
  const { rows } = await pagedReadOrFault('the read of persons', () =>
    readEveryRowById<EventPerson>((after) => {
      const query = db
        .from('persons')
        .select('id, given_name, family_name, clubs ( name )')
        .eq('event_id', eventId)
        .order('id');
      return (after === undefined ? query : query.gt('id', after))
        .limit(READ_PAGE)
        .returns<EventPerson[]>();
    }),
  );
  return rows;
}

/**
 * A name as Claude may read it: null when it holds an id, or an at sign. Somebody's address typed in a
 * name field is still their address.
 */
export const shownName = (value: unknown): string | null => {
  const name = plainText(value);
  return name && !name.includes('@') ? name : null;
};

export const eventPersonName = (person: EventPerson): string =>
  `${person.given_name} ${person.family_name}`.trim();

/** A person as a list names them: the whole name, and the club that tells two of one name apart. */
export interface AskedPerson {
  name: string;
  club?: string;
}

/** Who each entry of a list names, in its order (null: nobody it may go on with), and why not. */
export interface PeopleFound {
  people: (EventPerson | null)[];
  problems: string[];
}

const clubLabel = ({ clubs }: EventPerson): string =>
  clubs ? (shownName(clubs.name) ?? 'a club whose name cannot be shown') : 'no club';

/** The clubs of people of one name, each once as `pick` compares them: "Lyon AMHE", "no club". */
const clubsOf = (people: readonly EventPerson[]): string[] => [
  ...new Map(people.map(clubLabel).map((label) => [clubNameKey(label), label])).values(),
];

/** The problems by kind, in the order they are said; each names its people once. */
const PROBLEMS = {
  missing: (names: string, event: string) =>
    `Not on ${event}: ${names}. Add them first with draft_people, or correct the name.`,
  otherClub: (names: string, event: string) =>
    `On ${event} with another club: ${names}. Ask again with that club, or with none.`,
  several: (names: string, event: string) =>
    `Several people of one name on ${event}: ${names}. Say which one with \`club\`.`,
  twins: (names: string, event: string) =>
    `Several people of one name in one club on ${event}, whom MyClash cannot tell apart: ${names}. ` +
    'Register them in MyClash.',
  hidden: (names: string) =>
    `MyClash cannot show the name it has for ${names}. Register them in MyClash.`,
} as const;
type Problem = keyof typeof PROBLEMS;

/** The one person an entry names among those of that name, or the problem with it. */
function pick(
  named: readonly EventPerson[],
  club: string | undefined,
): EventPerson | { problem: Problem; clubs?: string[] } {
  if (named.length === 0) return { problem: 'missing' };
  const key = club && clubNameKey(club);
  const wanted = key ? named.filter((person) => clubNameKey(clubLabel(person)) === key) : named;
  if (wanted.length === 0) return { problem: 'otherClub', clubs: clubsOf(named) };
  const [person, ...others] = wanted;
  if (others.length > 0) {
    const clubs = clubsOf(wanted);
    return { problem: clubs.length > 1 ? 'several' : 'twins', clubs };
  }
  return shownName(eventPersonName(person!)) ? person! : { problem: 'hidden' };
}

/** The people of the Event a list names, and every problem it has, grouped. */
export function peopleByName(
  roster: readonly EventPerson[],
  asked: readonly AskedPerson[],
  eventName: string,
): PeopleFound {
  const byName = new Map<string | null, EventPerson[]>();
  for (const person of roster) {
    const key = sameNameKey({ givenName: person.given_name, familyName: person.family_name });
    byName.set(key, [...(byName.get(key) ?? []), person]);
  }
  const said = new Map<Problem, Set<string>>();
  const people = asked.map(({ name, club }, index) => {
    const key = sameNameKey({ givenName: name, familyName: null });
    const found = pick(key === null ? [] : (byName.get(key) ?? []), clubOrNone(club));
    if (!('problem' in found)) return found;
    const who = shownName(name.trim()) ?? `person ${index + 1} of the list`;
    const words = found.clubs ? `${who} (${found.clubs.join(' or ')})` : who;
    said.set(found.problem, (said.get(found.problem) ?? new Set()).add(words));
    return null;
  });
  const problems = (Object.keys(PROBLEMS) as Problem[]).flatMap((problem) => {
    const names = said.get(problem);
    return names ? [PROBLEMS[problem]([...names].join(', '), eventName)] : [];
  });
  return { people, problems };
}
