/**
 * The Fighters of two presented teams, as the scenes draw them (rulings 1827, 1838, 1839): the people who
 * hold a number, by number. Pure.
 *
 * Their names are on the scoreboard's own read, so they are there at the press. The presentation's answer
 * adds the photos, and where each name breaks.
 */
import type { BoutTeamAnswer } from '@myclash/types/lineups';
import type { PresentedPerson, PresentedTeam } from '@myclash/types/presentation';
import { initialsOf, splitName } from './name-size';

interface Holder {
  number: number;
  name: string;
}

export interface DrawnMember {
  number: number;
  /** Empty when the Fighter has no first name. */
  given: string;
  family: string;
  initials: string;
  photoUrl: string | null;
}

/** Who holds a number, as the scoreboard's read says it: no Reserve. Null: no team, or not known. */
export function holdersOf(team: BoutTeamAnswer | undefined): Holder[] | null {
  if (!team || team === 'unknown') return null;
  return team.members.flatMap(({ position, name }) =>
    position === null ? [] : [{ number: position, name }],
  );
}

const fullNameOf = ({ givenName, familyName }: PresentedPerson) =>
  `${givenName} ${familyName}`.trim();

/**
 * The scoreboard's names win: they are of the newest read of the bout. An answer about somebody who left
 * the number gives nothing. With a roster that the scoreboard could not read, the answer's names are
 * drawn. `keepSplit`: the names were drawn before the answer was there, and their lines stay.
 */
export function drawnMembersOf(
  team: BoutTeamAnswer | undefined,
  answer: PresentedTeam | null,
  keepSplit: boolean,
): DrawnMember[] {
  const said = answer?.members ?? [];
  const holders =
    holdersOf(team) ?? said.map((member) => ({ number: member.number, name: fullNameOf(member) }));
  return holders.map(({ number, name }) => {
    const own = said.find((member) => member.number === number && fullNameOf(member) === name);
    const [given, family] =
      own && !keepSplit ? [own.givenName.trim(), own.familyName.trim()] : splitName(name);
    const photoUrl = own?.photoUrl ?? null;
    return { number, given, family, initials: initialsOf(given, family), photoUrl };
  });
}

/** One number of the comparison. Null: that team has nobody there. */
export interface FacingMembers {
  number: number;
  red: DrawnMember | null;
  blue: DrawnMember | null;
}

/** The two teams number by number. A number that neither team names is no line. */
export function membersFaceToFace(
  red: readonly DrawnMember[],
  blue: readonly DrawnMember[],
): FacingMembers[] {
  const numbers = [...new Set([...red, ...blue].map(({ number }) => number))];
  const at = (members: readonly DrawnMember[], number: number) =>
    members.find((member) => member.number === number) ?? null;
  return numbers
    .sort((a, b) => a - b)
    .map((number) => ({ number, red: at(red, number), blue: at(blue, number) }));
}

/** One row up to five Fighters, and two above: the first is never the shorter one. */
export function rowsOf(members: readonly DrawnMember[]): DrawnMember[][] {
  if (members.length <= 5) return [[...members]];
  const half = Math.ceil(members.length / 2);
  return [members.slice(0, half), members.slice(half)];
}
