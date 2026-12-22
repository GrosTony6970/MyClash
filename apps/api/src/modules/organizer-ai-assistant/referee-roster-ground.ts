/**
 * referee-roster-ground.ts — the referee list of an Event as Claude's draft of it finds it (slice S8,
 * ruling 1063): who is on the list, who else is on the Event, the roles and days each of them has. The
 * tool and Apply read it here, so they compare the same thing.
 *
 * Somebody is their MyClash profile (`global_persons.id`): the referee list, the roles and the duties are
 * kept by it. Two people of the Event may share a name, one on the list and one not, so the names of both
 * lists are read together: whoever shares theirs is shown with their club.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { sameNameKey } from '../identity/same-name';
import type { EventPerson } from '../persons/person-by-name';
import type { RefereeSkill } from '../referees/event-skills';
import { loadDeclaredAvailability, type AvailabilityDay } from '../referees/referee-availability';
import type { RowOwners } from './row-actions';

export interface RosterGround {
  /**
   * Everybody of the referee list, then of the Event, by profile. Somebody whose name on the Event is not
   * the one of their profile is there under both.
   */
  roster: EventPerson[];
  /** Who is on the referee list. */
  listed: ReadonlySet<string>;
  /** People of the Event with no profile: they are in `roster` by an id nobody else has. */
  withoutProfile: ReadonlySet<string>;
  /** The roles the Event shows (ruling 1063.4), by the order of its list. */
  skills: RefereeSkill[];
  /** Every role of the Event by its id, the hidden ones too. */
  roleNames: ReadonlyMap<string, string>;
  /** The roles each person has, on the list or not, the hidden ones too, with their names. */
  held: ReadonlyMap<string, RefereeSkill[]>;
  days: ReadonlyMap<string, AvailabilityDay[]>;
}

type Names = { given_name: string | null; family_name: string | null; clubs: EventPerson['clubs'] };
type ListRow = { person_id: string; global_persons: Names | null };
type PersonRow = { id: string; global_person_id: string | null } & Names;

const personOf = (id: string, names: Names | null): EventPerson => ({
  id,
  given_name: names?.given_name ?? '',
  family_name: names?.family_name ?? '',
  clubs: names?.clubs ?? null,
});

async function readList(db: SupabaseClient, eventId: string): Promise<EventPerson[]> {
  const { data, error } = await db
    .from('event_referees')
    .select('person_id, global_persons ( given_name, family_name, clubs ( name ) )')
    .eq('event_id', eventId)
    .order('person_id');
  if (error) throw databaseFailed('the read of event_referees', error);
  return ((data ?? []) as unknown as ListRow[]).map((row) =>
    personOf(row.person_id, row.global_persons),
  );
}

/** The Event's people, page after page, each with the profile they are linked to. */
export const readPeople = (db: SupabaseClient, eventId: string): Promise<PersonRow[]> =>
  readEveryRowOfListOrFault<PersonRow & Record<string, unknown>>(
    'the read of persons',
    [eventId],
    (ids) =>
      db
        .from('persons')
        .select('id, global_person_id, given_name, family_name, clubs ( name )')
        .in('event_id', ids),
  );

/** Every active role anybody has at the Event, by person: somebody off the list keeps theirs. */
async function readHeld(
  db: SupabaseClient,
  eventId: string,
  all: readonly RefereeSkill[],
): Promise<Map<string, RefereeSkill[]>> {
  const rows = await readEveryRowOfListOrFault<{ id: string; person_id: string; role: string }>(
    'the read of referee_qualifications',
    [eventId],
    (ids) =>
      db
        .from('referee_qualifications')
        .select('id, person_id, role')
        .in('event_id', ids)
        .eq('active', true),
  );
  const roles = new Map<string, Set<string>>();
  for (const { person_id, role } of rows) {
    roles.set(person_id, (roles.get(person_id) ?? new Set<string>()).add(role));
  }
  // In the order of the Event's roles. One whose role is gone has no name: it still takes a place.
  return new Map(
    [...roles].map(([id, own]) => [
      id,
      [
        ...all.filter((skill) => own.has(skill.id)),
        ...[...own]
          .filter((role) => !all.some((skill) => skill.id === role))
          .sort()
          .map((role) => ({ id: role, name: '' })),
      ],
    ]),
  );
}

const keyOf = (person: EventPerson) =>
  sameNameKey({ givenName: person.given_name, familyName: person.family_name });

export async function readRosterGround(
  db: SupabaseClient,
  { qualifications }: Pick<RowOwners, 'qualifications'>,
  eventId: string,
): Promise<RosterGround> {
  const [list, people, all, declared] = await Promise.all([
    readList(db, eventId),
    readPeople(db, eventId),
    qualifications.listEventSkills(eventId),
    loadDeclaredAvailability(db, eventId),
  ]);
  const named = all.map(({ id, name }) => ({ id, name }));
  const held = await readHeld(db, eventId, named);
  const onList = new Map(list.map((person) => [person.id, person]));
  const others = people.flatMap((row) => {
    const person = personOf(row.global_person_id ?? row.id, row);
    const own = onList.get(person.id);
    // On the list under the same name: they are there already.
    return own && keyOf(own) === keyOf(person) ? [] : [person];
  });
  return {
    roster: [...list, ...others],
    listed: new Set(onList.keys()),
    withoutProfile: new Set(
      people.flatMap(({ id, global_person_id }) => (global_person_id ? [] : [id])),
    ),
    skills: all.filter((skill) => !skill.isHidden).map(({ id, name }) => ({ id, name })),
    roleNames: new Map(named.map(({ id, name }) => [id, name])),
    held,
    days: new Map([...declared].map(([id, { days }]) => [id, days])),
  };
}
