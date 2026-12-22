/**
 * people-add-action.ts — `add_people`, Claude's draft that adds a list of people to the Event (slice
 * S6; rulings 1049, 1050, 1053, 1061). Marie pastes 24 fighters into Claude, some with an address.
 * The draft stores who would be added, who is skipped and why, and the clubs to say, as previewed
 * then (`people-preview.ts`). The addresses are in the action only in memory: the save takes them out
 * (`draft-emails.ts`) and Apply gets them back. Its entry is plugged into `ROW_KINDS`.
 *
 * Nothing but the Event gone makes the draft misfit: somebody added by hand since is skipped at
 * Apply and named in its report, as the import does.
 */
import type { DraftSkip, ReadableDraftAction } from '@myclash/types';
import { z } from 'zod';
import { databaseFailed } from '../../common/database-failed';
import { plainText } from '../../common/plain-text';
import { containsUuidShape } from '../../common/uuid-shape';
import { isImportEmail } from '../persons/csv-import.service';
import { createPersonSchema } from '../persons/dto/persons.dto';
import type { PeoplePreview, PersonPreviewed } from '../persons/people-preview';
import type { PersonToAdd } from '../persons/roster-rows';
import { storedAddress } from './draft-emails';
import type { RowKind } from './row-actions';

type Action = Record<string, unknown>;

const isRecord = (value: unknown): value is Action =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A list's entries, whatever the stored action holds. */
const recordsIn = (value: unknown): Action[] =>
  Array.isArray(value) ? (value as unknown[]).filter(isRecord) : [];

/** At most this many people in one draft. */
export const MAX_PEOPLE_PER_DRAFT = 300;

/** A value as the import reads a cell: trimmed, and an empty one is none. */
const cell = (value: string | undefined) => value?.trim() || undefined;

/** One person as the action holds them: only what was given, the address as it is stored. */
function personEntry(person: PersonPreviewed): Action {
  const club = cell(person.club);
  const hemaRatingsId = cell(person.hemaRatingsId);
  const email = cell(person.email);
  return {
    givenName: person.givenName.trim(),
    familyName: person.familyName.trim(),
    ...(club ? { club } : {}),
    ...(hemaRatingsId ? { hemaRatingsId } : {}),
    ...(email ? { hasEmail: true, email: storedAddress(email) } : {}),
    ...(person.sameName ? { sameName: true } : {}),
  };
}

/** The `add_people` action of a preview; of a list as it was asked, with nothing previewed yet. */
export function addPeopleAction({
  people,
  skipped = [],
  newClubs = [],
  knownClubs = [],
}: { people: readonly PersonPreviewed[] } & Partial<PeoplePreview>): Action {
  return { kind: 'add_people', people: people.map(personEntry), skipped, newClubs, knownClubs };
}

/** The people a checked `add_people` action adds, each with their address when they have one. */
export const peopleToAdd = (action: Action): PersonToAdd[] =>
  action['people'] as unknown as PersonToAdd[];

/** The texts of a person, each by the add form's own rule; the HEMA Ratings id by the profile's. */
const TEXTS = [
  ['givenName', 'given name', createPersonSchema.shape.givenName],
  ['familyName', 'family name', createPersonSchema.shape.familyName],
  ['club', 'club', createPersonSchema.shape.newClubName],
  ['hemaRatingsId', 'HEMA Ratings id', z.string().max(100).optional()],
] as const;

/**
 * Why one person cannot be in the draft. A text is named by the person's place in the list and never
 * quoted (review M1): an address pasted in a name would go into the stored actions, and from there
 * into every answer.
 */
function personFaults(person: unknown, place: number): string[] {
  if (!isRecord(person)) return [`Person ${place} needs a given name and a family name`];
  const faults = TEXTS.flatMap(([field, words, rule]) => {
    const value = person[field];
    const where = `The ${words} of person ${place}`;
    if (typeof value === 'string' && value.includes('@')) {
      return [`${where} cannot hold an at sign: an address goes in \`email\` only`];
    }
    if (containsUuidShape(value)) return [`${where} cannot be an id`];
    return rule.safeParse(value).success ? [] : [`${where} is missing or too long`];
  });
  const email = emailFault(person);
  if (!email) return faults;
  // The names are shown only once nothing is wrong with them.
  const who = faults.length > 0 ? `person ${place}` : nameOf(person);
  return [...faults, `The email of ${who} ${email}`];
}

/** An address by the import's own rule, never quoted, or one the draft said it had and lost. */
function emailFault({ email, hasEmail }: Action): string | null {
  if (email === undefined) return hasEmail === true ? 'is not in the draft any more' : null;
  return typeof email === 'string' && isImportEmail(email) ? null : 'is not an address';
}

const nameOf = (person: Action) =>
  `${String(person['givenName'])} ${String(person['familyName'])}`.trim();

function addPeopleFaults(action: Action): string[] {
  const { people } = action;
  if (!Array.isArray(people) || people.length === 0) return ['A people draft adds somebody'];
  if (people.length > MAX_PEOPLE_PER_DRAFT) {
    return [`At most ${MAX_PEOPLE_PER_DRAFT} people in one draft`];
  }
  return people.flatMap((person, index) => personFaults(person, index + 1));
}

/**
 * The races: somebody added by hand after the owner read the roster is added a second time, as two
 * imports at once would. Two new people of one new club at once (two Applies) can make it twice.
 */
export const ADD_PEOPLE: RowKind = {
  faults: addPeopleFaults,
  async misfit(db, eventId) {
    const { data, error } = await db.from('events').select('id').eq('id', eventId).maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    return data ? null : { changed: true };
  },
  apply: (owners, eventId, actorUserId, action) =>
    owners.persons.addPeople(eventId, peopleToAdd(action), actorUserId),
};

/**
 * An `add_people` action in words, as the draft stored it. A person with an address is said to have
 * one; the address itself is not in the stored action.
 */
export function readableAddPeople(action: Action): ReadableDraftAction {
  return {
    kind: 'add_people',
    people: recordsIn(action['people']).map((person) => ({
      name: plainText(nameOf(person)),
      club: plainText(person['club']),
      hemaRatingsId: plainText(person['hemaRatingsId']),
      hasEmail: person['hasEmail'] === true,
      ...(person['sameName'] === true ? { sameName: true as const } : {}),
    })),
    skipped: recordsIn(action['skipped']).map((skip) => ({
      name: plainText(skip['name']),
      reason: skip['reason'] as DraftSkip['reason'],
    })),
    newClubs: recordsIn(action['newClubs']).map((club) => ({
      name: plainText(club['name']),
      like: plainText(club['like']),
    })),
    knownClubs: recordsIn(action['knownClubs']).map((club) => ({
      name: plainText(club['name']),
      is: plainText(club['is']),
    })),
  };
}
