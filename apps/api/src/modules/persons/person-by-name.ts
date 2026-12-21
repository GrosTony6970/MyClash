/**
 * person-by-name.ts — an Event's people by name, the one owner of how Claude's tools find somebody
 * on a roster (slice S6, ruling 1061.5; the model is `lices/lice-by-name.ts`). Marie says "register
 * Jean Martin". A name is matched whole, never as a part of another: in a list of 24 nobody sees that
 * "Jean Martin" became "Jean Martin-Dupont". Two names are one name by `sameNameKey`, whatever their
 * order, case, accents and spaces.
 *
 * A club tells two people of one name apart. It is compared whole too (`clubNameKey`), with the club
 * as the words show it: "no club" is the one who has none. Two of one name in one club cannot be told
 * apart from here. Whoever is found, when another person of the Event has their name, is shown with
 * their club: the words that follow then say which of the two.
 *
 * Every problem of a list is said at once, by kind, so that one corrected list is enough. This file says
 * what is wrong; its caller says what to do about it. The person's own text is echoed only when it holds
 * no id and no at sign; else by its place in the list.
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

/**
 * A person as the words show them: their name, and their club (null: none) when another person of the
 * Event has that name.
 */
export interface ShownPerson {
  name: string;
  club?: string | null;
}

/** "Jean Martin", "Jean Martin (Lyon AMHE)", and `more` inside the brackets. For Claude, in English. */
export function personWords({ name, club }: ShownPerson, ...more: string[]): string {
  const details = [...(club === undefined ? [] : [club ?? NO_CLUB]), ...more];
  return details.length > 0 ? `${name} (${details.join(', ')})` : name;
}

/**
 * How the words show somebody of a roster: with their club when another person of it has their name.
 * Null when they are not on it, or when the words could not show who they are.
 */
export function shownOf(roster: readonly EventPerson[], id: string): ShownPerson | null {
  const person = roster.find((one) => one.id === id);
  if (!person) return null;
  const key = keyOf(person);
  return shownAs(person, roster.filter((one) => keyOf(one) === key).length > 1);
}

const keyOf = (person: EventPerson): string | null =>
  sameNameKey({ givenName: person.given_name, familyName: person.family_name });

/** Two of one name that the words cannot tell apart are as bad as a name they cannot show: null. */
function shownAs(person: EventPerson, nameShared: boolean): ShownPerson | null {
  const name = shownName(eventPersonName(person));
  const club = clubShown(person);
  if (!name || (nameShared && club === undefined)) return null;
  return { name, ...(nameShared ? { club } : {}) };
}

/** Who each entry of a list names, in its order (null: nobody it may go on with), and why not. */
export interface PeopleFound {
  people: ((ShownPerson & { id: string }) | null)[];
  problems: PeopleProblem[];
}

/** One kind of problem of a list, with the people who have it. */
export interface PeopleProblem {
  kind: PeopleProblemKind;
  words: string;
}

const NO_CLUB = 'no club';

/** A person's club as the words show it: null for none, undefined when its name cannot be shown. */
const clubShown = ({ clubs }: EventPerson): string | null | undefined =>
  clubs ? (shownName(clubs.name) ?? undefined) : null;

/** Is a person still as the words showed them: the same name, and the same club when it was said? */
export const isShownAs = (person: EventPerson, { name, club }: ShownPerson): boolean =>
  eventPersonName(person) === name && (club === undefined || clubShown(person) === club);

const clubLabel = (person: EventPerson): string => {
  const club = clubShown(person);
  return club === undefined ? 'a club whose name cannot be shown' : (club ?? NO_CLUB);
};

/** The clubs of people of one name, each once as `pick` compares them: "Lyon AMHE", "no club". */
const clubsOf = (people: readonly EventPerson[]): string[] => [
  ...new Map(people.map(clubLabel).map((label) => [clubNameKey(label), label])).values(),
];

/** The problems by kind, in the order they are said; each names its people once. */
const PROBLEMS = {
  missing: (names: string, where: string) => `Not ${where}: ${names}.`,
  otherClub: (names: string, where: string) => `With another club ${where}: ${names}.`,
  several: (names: string, where: string) => `Several people of one name ${where}: ${names}.`,
  twins: (names: string, where: string) =>
    `Several people of one name in one club ${where}, whom MyClash cannot tell apart: ${names}.`,
  hidden: (names: string) => `MyClash cannot show the name or the club it has for ${names}.`,
} as const;
export type PeopleProblemKind = keyof typeof PROBLEMS;

/** The one person an entry names among those of that name, or the problem with it. */
function pick(
  named: readonly EventPerson[],
  club: string | undefined,
  nameShared: boolean,
): PeopleFound['people'][number] | { problem: PeopleProblemKind; clubs?: string[] } {
  if (named.length === 0) return { problem: 'missing' };
  const key = club && clubNameKey(club);
  const wanted = key ? named.filter((person) => clubNameKey(clubLabel(person)) === key) : named;
  if (wanted.length === 0) return { problem: 'otherClub', clubs: clubsOf(named) };
  const [person, ...others] = wanted;
  if (others.length > 0) {
    const clubs = clubsOf(wanted);
    return { problem: clubs.length > 1 ? 'several' : 'twins', clubs };
  }
  const shown = shownAs(person!, nameShared);
  return shown ? { id: person!.id, ...shown } : { problem: 'hidden' };
}

/**
 * The people a list names, and every problem it has, grouped. `roster` is the whole Event's, for the
 * names two people share; `among` says who of it may be meant, and `where` that in words ("on FAL
 * 2026", "in Longsword Open"). An entry of `asked` that is null is not asked here: it finds nobody, and is
 * no problem.
 */
export function peopleByName(
  roster: readonly EventPerson[],
  asked: readonly (AskedPerson | null)[],
  where: string,
  among: (person: EventPerson) => boolean = () => true,
): PeopleFound {
  const byName = new Map<string | null, EventPerson[]>();
  for (const person of roster) {
    const key = keyOf(person);
    byName.set(key, [...(byName.get(key) ?? []), person]);
  }
  const said = new Map<PeopleProblemKind, Set<string>>();
  const people = asked.map((entry, index) => {
    if (!entry) return null;
    const { name, club } = entry;
    const key = sameNameKey({ givenName: name, familyName: null });
    const ofTheName = key === null ? [] : (byName.get(key) ?? []);
    const found = pick(ofTheName.filter(among), clubOrNone(club), ofTheName.length > 1);
    if (!found || !('problem' in found)) return found;
    const who = shownName(name.trim()) ?? `person ${index + 1} of the list`;
    const words = found.clubs ? `${who} (${found.clubs.join(' or ')})` : who;
    said.set(found.problem, (said.get(found.problem) ?? new Set()).add(words));
    return null;
  });
  const problems = (Object.keys(PROBLEMS) as PeopleProblemKind[]).flatMap((kind) => {
    const names = said.get(kind);
    return names ? [{ kind, words: PROBLEMS[kind]([...names].join(', '), where) }] : [];
  });
  return { people, problems };
}
