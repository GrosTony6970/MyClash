import { fold } from '../../common/fold';
import { teamChanged, memberRefusal } from './team-member-refusals';
import { teamNameTaken } from './team-refusals';
import { isSameRoster } from '@myclash/types/team-view';
import { teamHolding, type TeamRoster } from './team-roster-read';
import { coded, listRefusal } from './team-rosters.refusals';
import type { RosterToSave, TeamToSave } from './team-rosters.types';

/**
 * What the check of several teams asks of the list itself, against the rosters as read: pure, no read.
 * The first refusal is thrown, with the names it is about in `params`.
 */

/** A team of the list beside the row it is, and as it will be. */
export interface ListedTeam {
  sent: TeamToSave;
  /** Null: a team to make. */
  stored: TeamRoster | null;
  /** Its name after the save. */
  name: string;
  /** What a refusal calls it: its stored name, as nothing is written then; a new team's is the one sent. */
  called: string;
  size: number;
}

/** A team of the list whose roster is saved. */
export type ListedRoster = ListedTeam & { roster: RosterToSave };
export const withRoster = (listed: readonly ListedTeam[]): ListedRoster[] =>
  listed.flatMap((team) => (team.sent.roster ? [{ ...team, roster: team.sent.roster }] : []));

export const peopleOf = ({ seats, reserves }: RosterToSave): string[] => [
  ...seats.map((seat) => seat.personId),
  ...reserves,
];

/** The row of each team that exists: one of this Tournament's, once in the list. */
export function storedTeamsOf(
  teams: readonly TeamToSave[],
  rosters: readonly TeamRoster[],
): Array<TeamRoster | null> {
  const seen = new Set<string>();
  return teams.map(({ teamId }) => {
    if (teamId === null) return null;
    const stored = rosters.find((roster) => roster.teamId === teamId);
    if (!stored) throw listRefusal('team_not_found');
    if (seen.has(teamId)) throw listRefusal('team_twice', { team: stored.name });
    seen.add(teamId);
    return stored;
  });
}

/**
 * A name that changes, or of a new team, is free once every team of the list has its final name: two
 * teams may swap theirs. Compared whole after `fold`, so "Élan" is taken by "elan". A name that does not
 * change is not asked, whatever another team is called.
 */
export function assertNamesFree(
  listed: readonly ListedTeam[],
  rosters: readonly TeamRoster[],
): void {
  const inList = new Set(listed.map((team) => team.sent.teamId));
  const others = rosters.filter((roster) => !inList.has(roster.teamId)).map((r) => r.name);
  for (const team of listed) {
    if (team.stored?.name === team.name) continue;
    const names = [...others, ...listed.filter((one) => one !== team).map((one) => one.name)];
    if (names.some((name) => fold(name) === fold(team.name))) {
      throw coded(teamNameTaken(), team.called, { name: team.name });
    }
  }
}

/** The roster read is the one of now: another organiser's save is not undone. */
export function assertAsRead({ sent, stored, called }: ListedTeam): void {
  if (stored === null || sent.teamId === null) return;
  if (!sent.expected || !isSameRoster(stored, sent.expected)) throw coded(teamChanged(), called);
}

/** The most Slots and Reserves of a team together (0291). */
const MOST_MEMBERS = 10;

/** One roster by itself: each seat once and none above the size, at most 10, the Captain a member. */
export function assertRosterHolds({ roster, size, called: team }: ListedRoster): void {
  const positions = roster.seats.map((seat) => seat.position);
  const twice = positions.find((position, at) => positions.indexOf(position) !== at);
  if (twice !== undefined) throw listRefusal('team_seat_twice', { team, seat: twice });
  const above = positions.find((position) => position > size);
  if (above !== undefined) {
    throw coded(memberRefusal('team_seat_above_size', { seat: above, size }), team);
  }
  const reserves = roster.reserves.length;
  if (size + reserves > MOST_MEMBERS) {
    throw coded(memberRefusal('team_members_cap', { size, reserves }), team);
  }
  const captain = roster.captainPersonId;
  if (captain !== null && !peopleOf(roster).includes(captain)) {
    throw listRefusal('team_captain_not_member', { team });
  }
}

/**
 * Each person has one place: once in the list, and on no team whose roster the list does not save. An
 * out team holds its members too (ruling 1080.3). `nameOf` names a person for `params`.
 */
export function assertOnePlaceEach(
  saved: readonly ListedRoster[],
  rosters: readonly TeamRoster[],
  nameOf: (personId: string) => string | undefined,
): void {
  const named = (personId: string): Record<string, string> => {
    const personName = nameOf(personId);
    return personName ? { personName } : {};
  };
  const others = rosters.filter((team) => !saved.some((one) => one.sent.teamId === team.teamId));
  const placed = new Set<string>();
  for (const { roster, called: team } of saved) {
    for (const personId of peopleOf(roster)) {
      if (placed.has(personId)) {
        throw listRefusal('team_person_twice', { team, ...named(personId) });
      }
      placed.add(personId);
      const elsewhere = teamHolding(others, personId);
      if (elsewhere) {
        const params = { ...named(personId), teamName: elsewhere.name };
        throw coded(memberRefusal('team_member_elsewhere', params), team);
      }
    }
  }
}
