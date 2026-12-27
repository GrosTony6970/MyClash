/**
 * team-fighters.ts — who fights for a side, as referee rule 8 reads it (ADR-016, 2026-11-13).
 *
 * A side is a Registration or a team (ADR-022). A Registration's side is its Fighter. Every named
 * member of a team fights the whole team Match, a Slot holder or a Reserve (ruling 1106, call 10).
 * The checker knows a person by their Global Person, so the board's team map is team id → the
 * Global Person of each member. A member with none is left out of the map, never put under ''
 * (two blanks would be one person), and makes the team one rule 8 cannot fully see: the unit that
 * holds it carries `uncheckedFighters` for the notice (`uncheckedTeam`, call 9).
 *
 * Pure: no I/O.
 */
import { sideKey } from '@myclash/types/side-key';
import type { TeamMemberPerson } from '@myclash/types/team-view';
import { uncheckedTeamIdsOf, type TeamRoster } from '../teams/team-roster-read';
import type { AssignmentBoardPool } from './assignment-board.service';

/** The board's team map and the teams rule 8 cannot fully see. */
export interface TeamFighters {
  /** Team id → the Global Person of each named member with one, Reserves included. */
  personIdsByTeam: Map<string, string[]>;
  /** The teams with a Slot with no name, a member with no Global Person, or no roster read. */
  uncheckedTeamIds: Set<string>;
}

/**
 * The map of the teams `teamIds` the board holds, from their `rosters`. A team the roster read did
 * not return maps to nobody and is unchecked (`uncheckedTeamIdsOf`): its unit carries the notice.
 */
export function teamFightersOf(
  teamIds: readonly string[],
  rosters: readonly TeamRoster[],
): TeamFighters {
  const personIdsByTeam = new Map<string, string[]>();
  for (const roster of rosters) {
    personIdsByTeam.set(
      roster.teamId,
      roster.members.flatMap((member) =>
        member.globalPersonId === null ? [] : [member.globalPersonId],
      ),
    );
  }
  return { personIdsByTeam, uncheckedTeamIds: uncheckedTeamIdsOf(teamIds, rosters) };
}

/**
 * The schedule board's team input: each named member with a Global Person, Reserves included. A
 * member with none is left out, never put under '' (two blanks would be one person).
 */
export function teamMemberPersonsOf(rosters: readonly TeamRoster[]): TeamMemberPerson[] {
  return rosters.flatMap((roster) =>
    roster.members.flatMap((member) =>
      member.globalPersonId === null
        ? []
        : [{ teamId: roster.teamId, personId: member.globalPersonId, personName: member.name }],
    ),
  );
}

type BoardBout = AssignmentBoardPool['matches'][number];
type TeamBout = Pick<BoardBout, 'redTeamId' | 'blueTeamId'>;

/** Every team a unit holds, a drafted unit's too: the teams on its seats and its bouts' sides. */
export function teamIdsOf(unit: {
  members: ReadonlyArray<Pick<AssignmentBoardPool['members'][number], 'kind' | 'sideId'>>;
  matches: readonly TeamBout[];
}): string[] {
  const ids = new Set<string>();
  for (const member of unit.members) if (member.kind === 'team') ids.add(member.sideId);
  for (const bout of unit.matches) {
    for (const team of [bout.redTeamId, bout.blueTeamId]) if (team) ids.add(team);
  }
  return [...ids];
}

/** The Registrations a unit holds with no Global Person: on its seats, and on its bouts' sides. */
function holdsUnknownFighter(
  unit: AssignmentBoardPool,
  unknownRegistrationIds: ReadonlySet<string>,
): boolean {
  if (unit.members.some((seat) => seat.kind !== 'team' && seat.personId === null)) return true;
  return unit.matches.some((bout) =>
    [bout.redRegistrationId, bout.blueRegistrationId].some(
      (id) => id !== null && unknownRegistrationIds.has(id),
    ),
  );
}

/**
 * The units, each marked `uncheckedFighters` when rule 8 cannot see all who fight in it: a team not
 * fully known, or a Fighter whose Person is linked to no Global Person. A Pool is read by its seats, a
 * Swiss round and a bracket bout by their sides.
 */
export function flagUncheckedUnits(
  units: readonly AssignmentBoardPool[],
  unchecked: { teamIds: ReadonlySet<string>; registrationIds: ReadonlySet<string> },
): AssignmentBoardPool[] {
  return units.map((unit) =>
    teamIdsOf(unit).some((id) => unchecked.teamIds.has(id)) ||
    holdsUnknownFighter(unit, unchecked.registrationIds)
      ? { ...unit, uncheckedFighters: true as const }
      : unit,
  );
}

/** Who fights for a side: a Registration's Fighter, or a team's named members. */
export interface SideFighters {
  /** Registration id → `global_persons.id` of its fighter. */
  personIdByRegistration: ReadonlyMap<string, string>;
  /** Team id → the `global_persons.id` of each named member (`teamFightersOf`). */
  personIdsByTeam: ReadonlyMap<string, readonly string[]>;
}

/** The people of one side: its Registration's Fighter, or every named member of its team. */
function peopleOf(
  registrationId: string | null,
  teamId: string | null | undefined,
  fighters: SideFighters,
): readonly string[] {
  if (teamId) return fighters.personIdsByTeam.get(teamId) ?? [];
  const person = registrationId ? fighters.personIdByRegistration.get(registrationId) : undefined;
  return person ? [person] : [];
}

/** A bout's known sides (a bracket placeholder is none), each by its key and its people. */
export function sidesOf(
  bout: BoardBout,
  fighters: SideFighters,
): Array<{ key: string; people: readonly string[] }> {
  const sides: Array<[string | null, string | null | undefined]> = [
    [bout.redRegistrationId, bout.redTeamId],
    [bout.blueRegistrationId, bout.blueTeamId],
  ];
  return sides.flatMap(([registrationId, teamId]) => {
    const key = sideKey(registrationId, teamId);
    return key === null ? [] : [{ key, people: peopleOf(registrationId, teamId, fighters) }];
  });
}

/** Everyone who fights in a unit: its seats (a team's: its members) and its bouts' sides. */
export function fightersOf(unit: AssignmentBoardPool, fighters: SideFighters): Set<string> {
  const people = new Set<string>();
  for (const seat of unit.members) {
    if (seat.kind === 'team') {
      for (const person of fighters.personIdsByTeam.get(seat.sideId) ?? []) people.add(person);
    } else if (seat.personId !== null) {
      people.add(seat.personId);
    }
  }
  for (const bout of unit.matches) {
    for (const side of sidesOf(bout, fighters)) {
      for (const person of side.people) people.add(person);
    }
  }
  return people;
}
