import { describe, expect, it } from 'vitest';
import {
  createBody,
  formOf,
  membersBody,
  membersChanged,
  teamTournamentOf,
  updateBody,
  type Team,
} from './team-form';

const lyon: Team = {
  id: 'team-1',
  tournamentId: 'tt-1',
  name: 'Lyon',
  slug: 'lyon',
  size: 3,
  seed: null,
  color: null,
  logoUrl: null,
  members: [
    { personId: 'p-ben', name: 'Ben', position: 2, captain: false, checked: true },
    { personId: 'p-chloe', name: 'Chloé', position: null, captain: true, checked: false },
  ],
  unchecked: true,
};
const form = (size: string) => ({ name: 'Lyon', size, color: '', seed: '' });

/** The team dialog's bodies, as `CreateTeamDto`, `UpdateTeamDto` and the members write take them. */
describe('the team bodies', () => {
  // The size changes with the members, through their own write (slice 1c-2a, call 3).
  it('a save sends no size', () => {
    expect(updateBody({ name: 'Lyon', size: '4', color: 'red', seed: '3' })).toEqual({
      name: 'Lyon',
      color: 'red',
      seed: 3,
    });
  });

  it('a new team starts with no size when its Tournament has no default', () => {
    expect(formOf(null, null)).toEqual({ name: '', size: '', color: '', seed: '' });
    expect(createBody(formOf(null, null))).toEqual({ name: '' });
  });

  it('reads a team Tournament from the Event list, and passes over an individual one', () => {
    expect(teamTournamentOf({ id: 't-1', name: 'Longsword', entrant_kind: 'individual' })).toBe(
      null,
    );
    expect(
      teamTournamentOf({ id: 'tt-1', name: 'Team', entrant_kind: 'team', team_default_size: 3 }),
    ).toEqual({ id: 'tt-1', name: 'Team', color: null, teamDefaultSize: 3 });
  });
});

describe('the members write', () => {
  it('is sent when the size typed differs from the size loaded', () => {
    expect(membersChanged(lyon, form('4'))).toBe(true);
  });

  // A rename, or a size cleared (the stored one stays), is a save alone.
  it('is not sent for the same size, or a blank one', () => {
    expect(membersChanged(lyon, form('3'))).toBe(false);
    expect(membersChanged(lyon, form(''))).toBe(false);
  });

  it('sends the new size with the seats, Reserves and Captain as loaded', () => {
    expect(membersBody(lyon, form('4'))).toEqual({
      size: 4,
      seats: [{ position: 2, personId: 'p-ben' }],
      reserves: ['p-chloe'],
      captainPersonId: 'p-chloe',
    });
    expect(membersBody({ ...lyon, members: [] }, form('2'))).toEqual({
      size: 2,
      seats: [],
      reserves: [],
      captainPersonId: null,
    });
  });
});
