/**
 * The members of the two teams on the big screen (rulings 1827, 1839): the people who hold a number, by
 * number. Never a Reserve, and nothing of a declared Order: with a blind line-up it is a secret until the
 * reveal, so this file reads neither the Orders nor whether there is one.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PresentedPerson, PresentedTeam } from '@myclash/types/presentation';
import { databaseFailed } from '../../common/database-failed';
import { teamRostersOf } from '../teams/team-roster-read';

/** An Event's Person as the screen names one: a presented Fighter, or a member of a team. */
export interface NamedPerson {
  given_name: string | null;
  family_name: string | null;
  global_persons: { photo_url: string | null } | null;
}

/** The name in its two parts, and the photo that the scoreboard shows. No id gets through. */
export const presentedPersonOf = (person: NamedPerson): PresentedPerson => ({
  givenName: person.given_name ?? '',
  familyName: person.family_name ?? '',
  photoUrl: person.global_persons?.photo_url ?? null,
});

type Members = PresentedTeam['members'];

/**
 * The screen holds two rows of five. A team's size is ten at most (0281), but no check holds a member's
 * number to that size, so the list is cut here.
 */
const MOST = 10;

/**
 * The members of these teams, by team id. `teamRostersOf` says who is in a team, and in the order of the
 * numbers. Somebody who left between the two reads has no row in the second, and is left out.
 */
export async function membersOfTeams(
  db: SupabaseClient,
  teamIds: string[],
): Promise<Map<string, Members>> {
  const teams = (await teamRostersOf(db, { teamIds })).map(({ teamId, members }) => ({
    teamId,
    holders: members
      .flatMap(({ personId, position }) => (position === null ? [] : [{ personId, position }]))
      .slice(0, MOST),
  }));
  const ids = teams.flatMap(({ holders }) => holders.map(({ personId }) => personId));
  const { data, error } = await db
    .from('persons')
    .select('id, given_name, family_name, global_persons(photo_url)')
    .in('id', ids);
  if (error) throw databaseFailed('the read of persons', error);
  const people = new Map(
    ((data ?? []) as unknown as (NamedPerson & { id: string })[]).map((row) => [row.id, row]),
  );
  return new Map(
    teams.map(({ teamId, holders }) => [
      teamId,
      holders.flatMap(({ personId, position }) => {
        const person = people.get(personId);
        return person ? [{ number: position, ...presentedPersonOf(person) }] : [];
      }),
    ]),
  );
}
