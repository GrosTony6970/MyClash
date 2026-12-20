/**
 * people-preview.ts — what adding a list of people to an Event would do, with no write (slice S6,
 * ruling 1061). Claude shows it to Marie before her yes: who is added, who is skipped and why, whose
 * name somebody else of the Event already has, and the clubs that are new. It asks the same owners
 * the write asks (`PersonsService.addPeople`): the roster read whole, `importDuplicateReason` and
 * `lookUpClub`.
 *
 * The Event can change between the two: the write asks them all again, and its report says what it
 * did.
 */
import type { DraftSkip } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { plainText } from '../../common/plain-text';
import { clubNameKey, lookUpClub } from './club-by-name';
import { importDuplicateReason, personNameKey } from './duplicate-guard';
import { readEventRoster, type RosterRow } from './event-roster';
import { listSkipReason, type PersonToAdd } from './roster-rows';

/**
 * A person who would be added. `sameName`: the Event already has somebody else of this name; the
 * address tells them apart, so both stay.
 */
export type PersonPreviewed = PersonToAdd & { sameName?: true };

/** A Club the write would make, and the known one nearest to it by name, when there is one. */
export interface NewClub {
  name: string;
  like?: string;
}

export interface PeoplePreview {
  people: PersonPreviewed[];
  skipped: DraftSkip[];
  newClubs: NewClub[];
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
  const onEvent = keysOf(await readEventRoster(db, eventId));
  const earlier = keysOf([]);
  const people: PersonPreviewed[] = [];
  const skipped: DraftSkip[] = [];
  for (const person of asked) {
    const emailKey = person.email?.toLowerCase();
    const nameKey = personNameKey(person.givenName, person.familyName);
    const reason = importDuplicateReason(emailKey, nameKey, onEvent, earlier);
    if (reason) {
      const name = `${person.givenName} ${person.familyName}`;
      skipped.push({ name, reason: listSkipReason(reason) });
      continue;
    }
    people.push(onEvent.names.has(nameKey) ? { ...person, sameName: true } : person);
    if (emailKey) earlier.emails.add(emailKey);
    earlier.names.add(nameKey);
  }
  return { people, skipped, newClubs: await newClubsOf(db, people) };
}

/** The clubs the people name that MyClash does not know, each once, in the order given. */
async function newClubsOf(
  db: SupabaseClient,
  people: readonly PersonPreviewed[],
): Promise<NewClub[]> {
  const named = new Map<string, string>();
  for (const { club } of people) {
    if (club && !named.has(clubNameKey(club))) named.set(clubNameKey(club), club);
  }
  const newClubs: NewClub[] = [];
  for (const name of named.values()) {
    const { same, closest } = await lookUpClub(db, name);
    if (same) continue;
    const like = plainText(closest?.name);
    // A stored Club's name is nobody's address, but one typed there by mistake is never shown.
    newClubs.push(like && !like.includes('@') ? { name, like } : { name });
  }
  return newClubs;
}
