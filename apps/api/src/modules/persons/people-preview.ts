/**
 * people-preview.ts — what adding a list of people to an Event would do, with no write (slice S6,
 * ruling 1061). Claude shows it to Marie before her yes: who is added, who is skipped and why, whose
 * name is there already (perhaps the same person), and the clubs: the new ones, and the ones known by
 * an abbreviation. It asks the same owners the write asks (`PersonsService.addPeople`): the roster
 * read whole, `importDuplicateReason`, `clubOrNone` and `lookUpClub`.
 *
 * The Event can change between the two: the write asks them all again, and its report says what it
 * did.
 */
import type { DraftSkip } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { plainText } from '../../common/plain-text';
import { sameNameKey } from '../identity/same-name';
import { clubNameKey, clubOrNone, lookUpClub } from './club-by-name';
import { importDuplicateReason, personNameKey } from './duplicate-guard';
import { readEventRoster, type RosterRow } from './event-roster';
import { listSkipReason, type PersonToAdd } from './roster-rows';

/**
 * A person who would be added. `sameName`: somebody of the Event, or earlier in the list, has the
 * same name (`identity/same-name.ts`, in any order, case or accents), and the skip rule did not call
 * them one person. They may still be: an address beside none, or two addresses, proves nothing.
 */
export type PersonPreviewed = PersonToAdd & { sameName?: true };

/** A Club the write would make, and the known one nearest to it by name, when there is one. */
export interface NewClub {
  name: string;
  like?: string;
}

/** A known Club somebody named by its abbreviation; no `is`: its name cannot be shown. */
export interface KnownClub {
  name: string;
  is?: string;
}

export interface PeoplePreview {
  people: PersonPreviewed[];
  skipped: DraftSkip[];
  newClubs: NewClub[];
  knownClubs: KnownClub[];
}

/** The addresses and the names of a roster, as the duplicate rule compares them. */
function keysOf(roster: readonly RosterRow[]) {
  const emails = roster.flatMap(({ email }) => (email ? [email.toLowerCase()] : []));
  const names = roster.map((person) => personNameKey(person.given_name, person.family_name));
  return { emails: new Set(emails), names: new Set(names) };
}

export async function previewPeople(
  db: SupabaseClient,
  eventId: string,
  asked: readonly PersonToAdd[],
): Promise<PeoplePreview> {
  const roster = await readEventRoster(db, eventId);
  const onEvent = keysOf(roster);
  const earlier = keysOf([]);
  const namesSeen = new Set(
    roster.map((row) => sameNameKey({ givenName: row.given_name, familyName: row.family_name })),
  );
  const people: PersonPreviewed[] = [];
  const skipped: DraftSkip[] = [];
  for (const given of asked) {
    const person = { ...given, club: clubOrNone(given.club) };
    const anyOrder = sameNameKey(person);
    const sameName = anyOrder !== null && namesSeen.has(anyOrder);
    namesSeen.add(anyOrder);
    const emailKey = person.email?.toLowerCase();
    const nameKey = personNameKey(person.givenName, person.familyName);
    const reason = importDuplicateReason(emailKey, nameKey, onEvent, earlier);
    if (reason) {
      const name = `${person.givenName} ${person.familyName}`;
      skipped.push({ name, reason: listSkipReason(reason) });
      continue;
    }
    people.push(sameName ? { ...person, sameName } : person);
    if (emailKey) earlier.emails.add(emailKey);
    earlier.names.add(nameKey);
  }
  return { people, skipped, ...(await clubsOf(db, people)) };
}

/** A stored Club's name is nobody's address, but one typed there by mistake is never shown. */
function shownClub(name: string | undefined): string | undefined {
  const shown = plainText(name);
  return shown?.includes('@') ? undefined : shown;
}

/**
 * The clubs the people name, each once, in the order given: the ones MyClash does not know, and the
 * ones it knows by their abbreviation. One known by its own name needs no word.
 */
async function clubsOf(
  db: SupabaseClient,
  people: readonly PersonPreviewed[],
): Promise<Pick<PeoplePreview, 'newClubs' | 'knownClubs'>> {
  const named = new Map<string, string>();
  for (const { club } of people) {
    if (club && !named.has(clubNameKey(club))) named.set(clubNameKey(club), club);
  }
  const newClubs: NewClub[] = [];
  const knownClubs: KnownClub[] = [];
  for (const [key, name] of named) {
    const { same, closest } = await lookUpClub(db, name);
    if (!same) {
      const like = shownClub(closest?.name);
      newClubs.push(like ? { name, like } : { name });
    } else if (clubNameKey(same.name) !== key) {
      const is = shownClub(same.name);
      knownClubs.push(is ? { name, is } : { name });
    }
  }
  return { newClubs, knownClubs };
}
