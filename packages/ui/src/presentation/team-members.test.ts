import type { BoutTeam } from '@myclash/types/lineups';
import type { PresentedTeam } from '@myclash/types/presentation';
import { describe, expect, it } from 'vitest';
import {
  drawnMembersOf,
  holdersOf,
  membersFaceToFace,
  rowsOf,
  type DrawnMember,
} from './team-members';

/** Lyon Blades, all invented: Anna, Maria Luisa and Cara hold a number, and Rosa is a Reserve. */
const LYON: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 's-1', position: 1, name: 'Anna Verdier' },
    { teamSlotId: 's-2', position: 2, name: 'Maria Luisa Conti' },
    { teamSlotId: 's-3', position: 3, name: 'Cara Morel' },
    { teamSlotId: 's-4', position: null, name: 'Rosa Roux' },
  ],
};
const says = (members: PresentedTeam['members']): PresentedTeam => ({
  kind: 'team',
  name: 'Lyon Blades',
  colour: null,
  logoUrl: null,
  members,
});
const ANSWER = says([
  { number: 1, givenName: 'Anna', familyName: 'Verdier', photoUrl: '/anna.png' },
  { number: 2, givenName: 'Maria Luisa', familyName: 'Conti', photoUrl: '/maria.png' },
  { number: 3, givenName: 'Cara', familyName: 'Morel', photoUrl: null },
]);
/** "1 Anna|Verdier /anna.png" */
const lines = (members: DrawnMember[]) =>
  members.map(({ number, given, family, photoUrl }) => `${number} ${given}|${family} ${photoUrl}`);

describe('holdersOf', () => {
  it('is the people who hold a number, and no Reserve', () => {
    expect(holdersOf(LYON)?.map(({ number, name }) => `${number} ${name}`)).toEqual([
      '1 Anna Verdier',
      '2 Maria Luisa Conti',
      '3 Cara Morel',
    ]);
  });

  it.each([null, undefined, 'unknown'] as const)('is not known for %s', (team) =>
    expect(holdersOf(team)).toBeNull(),
  );
});

describe('drawnMembersOf', () => {
  it('has the names before the answer is there', () => {
    expect(lines(drawnMembersOf(LYON, null, false))).toEqual([
      '1 Anna|Verdier null',
      '2 Maria|Luisa Conti null',
      '3 Cara|Morel null',
    ]);
  });

  it('gets the photos and the two parts of each name from the answer', () => {
    const drawn = drawnMembersOf(LYON, ANSWER, false);
    expect(lines(drawn)).toEqual([
      '1 Anna|Verdier /anna.png',
      '2 Maria Luisa|Conti /maria.png',
      '3 Cara|Morel null',
    ]);
    expect(drawn.map(({ initials }) => initials)).toEqual(['AV', 'MC', 'CM']);
  });

  it('keeps the lines of the names that the hall is reading, and adds the photos', () => {
    expect(lines(drawnMembersOf(LYON, ANSWER, true))[1]).toBe('2 Maria|Luisa Conti /maria.png');
  });

  // Number 1 went to Zoé since the answer: never her name under Anna's photo.
  it('takes nothing of an answer about somebody who left the number', () => {
    const [anna, ...rest] = LYON.members;
    const corrected = { ...LYON, members: [{ ...anna!, name: 'Zoé Lambert' }, ...rest] };
    expect(lines(drawnMembersOf(corrected, ANSWER, false))[0]).toBe('1 Zoé|Lambert null');
  });

  it('draws the names of the answer when the scoreboard could not read the roster', () => {
    expect(lines(drawnMembersOf('unknown', ANSWER, false))[1]).toBe(
      '2 Maria Luisa|Conti /maria.png',
    );
    expect(drawnMembersOf('unknown', null, false)).toEqual([]);
  });

  it('keeps the names when the server could not read the members', () => {
    expect(drawnMembersOf(LYON, says([]), false)).toHaveLength(3);
  });
});

const member = (number: number): DrawnMember => ({
  number,
  given: '',
  family: `No${number}`,
  initials: 'N',
  photoUrl: null,
});
const numbers = (...all: number[]) => all.map(member);

describe('membersFaceToFace', () => {
  it('goes number by number, and leaves the place of a number that one team has not', () => {
    const facing = membersFaceToFace(numbers(1, 2, 4), numbers(1, 3));
    expect(facing.map(({ number, red, blue }) => [number, red?.family, blue?.family])).toEqual([
      [1, 'No1', 'No1'],
      [2, 'No2', undefined],
      [3, undefined, 'No3'],
      [4, 'No4', undefined],
    ]);
  });
});

describe('rowsOf', () => {
  it.each([
    [1, [1]],
    [5, [5]],
    [6, [3, 3]],
    [7, [4, 3]],
    [10, [5, 5]],
  ])('%i Fighters', (count, rows) => {
    const members = numbers(...Array.from({ length: count }, (_, at) => at + 1));
    expect(rowsOf(members).map((row) => row.length)).toEqual(rows);
    expect(rowsOf(members).flat()).toEqual(members);
  });
});
