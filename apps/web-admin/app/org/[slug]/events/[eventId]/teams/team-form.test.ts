import { describe, expect, it } from 'vitest';
import type { EventPerson } from '@/lib/event-person-search';
import {
  createBody,
  formAfter,
  formOf,
  formUnprotected,
  memberCandidates,
  membersBody,
  membersChanged,
  placeUnprotected,
  reserveFits,
  seatSize,
  shownSeats,
  teamTournamentOf,
  updateBody,
  withCaptain,
  withMember,
  withoutMember,
  type Team,
  type TeamForm,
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
  composition: null,
  outStatus: null,
};
const form = (size: string, members = lyon.members): TeamForm => ({
  name: 'Lyon',
  size,
  color: '',
  seed: '',
  members,
});
const person = (id: string, name: string, globalPersonId: string | null): EventPerson => ({
  id,
  givenName: name,
  familyName: 'Roux',
  clubLabel: null,
  globalPersonId,
});
const ANNA = person('p-anna', 'Anna', 'gp-anna');
const DAN = person('p-dan', 'Dan', null);

/** Lyon's roster as the members write's `expected`. */
const READ = {
  size: 3,
  members: [
    { personId: 'p-ben', position: 2, captain: false },
    { personId: 'p-chloe', position: null, captain: true },
  ],
};

/** The team dialog's bodies, as `CreateTeamDto`, `UpdateTeamDto` and the members write take them. */
describe('the team bodies', () => {
  // The size changes with the members, through their own write (slice 1c-2a, call 3).
  it('a save sends no size and no member', () => {
    expect(updateBody(lyon, { ...form('4'), color: 'red', seed: '3' })).toEqual({
      color: 'red',
      seed: 3,
    });
  });

  it('a save sends each field that changed, a cleared one as null, and no other', () => {
    const seeded: Team = { ...lyon, color: 'red', seed: 3 };
    const same = { ...form('3'), color: 'red', seed: '3' };
    expect(updateBody(seeded, same)).toEqual({});
    expect(updateBody(seeded, { ...same, name: ' Lyon ', seed: '03' })).toEqual({});
    expect(updateBody(seeded, { ...same, name: 'Lyon Steel' })).toEqual({ name: 'Lyon Steel' });
    expect(updateBody(seeded, { ...same, color: '' })).toEqual({ color: null });
    expect(updateBody(seeded, { ...same, seed: '' })).toEqual({ seed: null });
  });

  // Call 22: a new team names its members once it exists.
  it('a new team starts with no size when its Tournament has no default, and no member', () => {
    expect(formOf(null, null)).toEqual({ name: '', size: '', color: '', seed: '', members: [] });
    expect(createBody(formOf(null, null))).toEqual({ name: '' });
  });

  it('reads a team Tournament from the Event list, and passes over an individual one', () => {
    expect(teamTournamentOf({ id: 't-1', name: 'Longsword', entrant_kind: 'individual' })).toBe(
      null,
    );
    expect(
      teamTournamentOf({ id: 'tt-1', name: 'Team', entrant_kind: 'team', team_default_size: 3 }),
    ).toEqual({
      id: 'tt-1',
      name: 'Team',
      color: null,
      teamDefaultSize: 3,
      teamDuels: null,
      teamRules: null,
      weapon: null,
      seatWeapons: [],
      armoury: null,
    });
  });

  it('reads a team Tournament’s Armoury through its reader', () => {
    const row = { id: 'tt-1', name: 'Team', entrant_kind: 'team' };
    expect(
      teamTournamentOf({ ...row, armoury: [{ name: ' Rapier ', count: 2 }, { name: '' }] })
        ?.armoury,
    ).toEqual([{ name: 'Rapier', count: 2 }]);
  });

  // "Refresh ratings" needs a rating rule and a weapon (slice 7a, Call 7).
  it('reads a team Tournament’s team rules and weapon; an empty weapon is none', () => {
    const cap = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };
    const row = { id: 'tt-1', name: 'Team', entrant_kind: 'team', team_rules: [cap] };
    expect(teamTournamentOf({ ...row, weapon: 'Longsword' })).toMatchObject({
      teamRules: [cap],
      weapon: 'Longsword',
    });
    expect(teamTournamentOf({ ...row, weapon: '' })?.weapon).toBeNull();
  });

  // The Teams screen's "Paris has 3 seats for 4 duels" (slice 6 plan, Q2, B11a).
  it('reads a team Tournament’s series of duels from its stored rules', () => {
    const teamDuels = {
      pool: { count: 3, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    };
    const row = {
      id: 'tt-1',
      name: 'Team',
      entrant_kind: 'team',
      ruleset_config: { matchFormat: { teamDuels } },
    };
    expect(teamTournamentOf(row)?.teamDuels).toEqual(teamDuels);
    // A stored value that is no object is none.
    const odd = { ...row, ruleset_config: { matchFormat: { teamDuels: 4 } } };
    expect(teamTournamentOf(odd)?.teamDuels).toBeNull();
  });

  // An archive restore copies the stored rules raw (B11a review, the cast): a hand-edited copy
  // with a phase missing, or a count that is no number, is no series, and nothing throws.
  it.each([
    [
      'a phase missing',
      { pool: { count: 3, fightAll: true }, bracket: { count: 4, fightAll: false } },
    ],
    [
      'a count that is a string',
      {
        pool: { count: '3', fightAll: true },
        bracket: { count: 4, fightAll: false },
        finals: { count: 3, fightAll: false },
      },
    ],
    [
      'a phase with no fightAll',
      {
        pool: { count: 3 },
        bracket: { count: 4, fightAll: false },
        finals: { count: 3, fightAll: false },
      },
    ],
  ])('reads a stored series with %s as none', (_, teamDuels) => {
    const row = {
      id: 'tt-1',
      name: 'Team',
      entrant_kind: 'team',
      ruleset_config: { matchFormat: { teamDuels } },
    };
    expect(teamTournamentOf(row)?.teamDuels).toBeNull();
  });
});

describe('the members write', () => {
  it('is sent when the size typed differs from the size loaded', () => {
    expect(membersChanged(lyon, form('4'))).toBe(true);
  });

  // A rename, or a size cleared (the stored one stays), is a save alone.
  it('is not sent for the same size, or a blank one, and the same roster in another order', () => {
    expect(membersChanged(lyon, form('3'))).toBe(false);
    expect(membersChanged(lyon, form(''))).toBe(false);
    expect(membersChanged(lyon, form('3', [...lyon.members].reverse()))).toBe(false);
  });

  // Ruling R1 widened: the seats, the Reserves and the captain, each against the roster loaded.
  it('is sent for a seat named, emptied or moved, a Reserve, or another captain', () => {
    expect(membersChanged(lyon, withMember(form('3'), ANNA, 1))).toBe(true);
    expect(membersChanged(lyon, withoutMember(form('3'), 'p-ben'))).toBe(true);
    expect(membersChanged(lyon, withMember(form('3'), ANNA, null))).toBe(true);
    expect(membersChanged(lyon, withCaptain(form('3'), 'p-ben'))).toBe(true);
    expect(membersChanged(lyon, withCaptain(form('3'), null))).toBe(true);
    const moved = form('3', [{ ...lyon.members[0]!, position: 3 }, lyon.members[1]!]);
    expect(membersChanged(lyon, moved)).toBe(true);
  });

  it('sends the size typed and the roster as edited, seats by number', () => {
    const edited = withCaptain(withMember(withMember(form('4'), ANNA, 3), DAN, 1), 'p-anna');
    expect(membersBody(lyon, edited)).toEqual({
      size: 4,
      seats: [
        { position: 1, personId: 'p-dan' },
        { position: 2, personId: 'p-ben' },
        { position: 3, personId: 'p-anna' },
      ],
      reserves: ['p-chloe'],
      captainPersonId: 'p-anna',
      expected: READ,
    });
    expect(membersBody(lyon, form('', []))).toEqual({
      size: 3,
      seats: [],
      reserves: [],
      captainPersonId: null,
      expected: READ,
    });
  });
});

// The loaded team is replaced after a refused save: the form follows it, field by field.
describe('the form once the loaded team is replaced', () => {
  const now: Team = { ...lyon, name: 'Lyon Lions', size: 4, color: 'red', seed: 2, members: [] };

  it('takes each value of now for a field left as loaded, a blank size too, and the roster of now', () => {
    const next = { name: 'Lyon Lions', size: '4', color: 'red', seed: '2', members: [] };
    expect(formAfter(form('3'), lyon, now)).toEqual(next);
    expect(formAfter({ ...form(''), name: ' Lyon ' }, lyon, now)).toEqual(next);
  });

  it('keeps each field changed, as typed', () => {
    const typed = { name: 'Lyon Steel', size: '5', color: 'blue', seed: '07' };
    expect(formAfter({ ...form('5'), ...typed }, lyon, now)).toEqual({ ...typed, members: [] });
    // Cleared is a change too.
    const cleared = formAfter(
      { ...form('3'), color: '', seed: '' },
      { ...lyon, seed: 1, color: 'green' },
      now,
    );
    expect([cleared.color, cleared.seed]).toEqual(['', '']);
  });
});

describe('the members as edited', () => {
  // Call 9: a just-picked Person with no MyClash profile is marked before Save.
  it('a Person picked is checked only with a MyClash profile, and is nobody’s captain', () => {
    const members = withMember(withMember(form('3', []), ANNA, 1), DAN, null).members;
    expect(members).toEqual([
      { personId: 'p-anna', name: 'Anna Roux', position: 1, captain: false, checked: true },
      { personId: 'p-dan', name: 'Dan Roux', position: null, captain: false, checked: false },
    ]);
  });

  // A list that did not carry the profile at all (an older API, a narrower read) is no all-clear.
  it('a Person picked with no profile field in the list is not checked', () => {
    const { globalPersonId: _left, ...eve } = person('p-eve', 'Eve', 'gp-eve');
    const [member] = withMember(form('3', []), eve as EventPerson, 1).members;
    expect(member?.checked).toBe(false);
  });

  it('a member removed takes the captain mark with them', () => {
    expect(withoutMember(form('3'), 'p-chloe').members.some((m) => m.captain)).toBe(false);
  });

  it('numbers the seats by the size typed, else the size loaded', () => {
    expect(seatSize('4', 3)).toBe(4);
    expect(seatSize('', 3)).toBe(3);
    expect(seatSize('11', 3)).toBe(3);
    expect(seatSize('0', 0)).toBe(0);
  });

  // Ruling 1115: the server refuses the cut while seat 4 is named, so seat 4 stays in sight.
  it('shows a seat above the size while it is named', () => {
    const benOn4 = form('2', [{ ...lyon.members[0]!, position: 4 }]);
    expect(shownSeats(benOn4, 2)).toBe(4);
    expect(shownSeats(withoutMember(benOn4, 'p-ben'), 2)).toBe(2);
  });

  it('takes one more Reserve only while seats and Reserves stay under 10', () => {
    expect(reserveFits(form('8'), 8)).toBe(true);
    expect(reserveFits(form('9'), 9)).toBe(false);
    expect(reserveFits(form('10', []), 10)).toBe(false);
  });
});

// The same cases as the server's `uncheckedTeam` (team-roster-read.test.ts): the dialog's mark
// and the server's answer must agree on every saved roster.
describe('the "Not protected" rule, as the server answers it', () => {
  const at = (n: number | null, checked: boolean, id = `p-${n}`) => ({
    personId: id,
    name: id,
    position: n,
    captain: false,
    checked,
  });
  const full = [at(1, true), at(2, true), at(3, true)];

  it('is false when every seat is named and every member has a MyClash profile', () => {
    expect(formUnprotected(form('3', full), 3)).toBe(false);
    expect(formUnprotected(form('3', [...full, at(null, true, 'p-r')]), 3)).toBe(false);
  });

  it('is true for a seat with no name', () => {
    expect(formUnprotected(form('3', full.slice(0, 2)), 3)).toBe(true);
  });

  it('is true for a seat holder with no MyClash profile', () => {
    expect(formUnprotected(form('3', [...full.slice(0, 2), at(3, false)]), 3)).toBe(true);
  });

  it('is true for a Reserve with no MyClash profile: a Reserve fights the whole team Match', () => {
    expect(formUnprotected(form('3', [...full, at(null, false, 'p-r')]), 3)).toBe(true);
  });

  it('is true for a team with nobody named', () => {
    expect(formUnprotected(form('3', []), 3)).toBe(true);
  });

  it('marks each place alike: an empty seat of the team, never an empty one above the size', () => {
    expect(placeUnprotected(undefined, false)).toBe(true);
    expect(placeUnprotected(undefined, true)).toBe(false);
    expect(placeUnprotected(at(4, false), true)).toBe(true);
    expect(placeUnprotected(at(1, true), false)).toBe(false);
  });
});

describe('the people the picker offers', () => {
  const paris: Team = {
    ...lyon,
    id: 'team-2',
    name: 'Paris Steel',
    members: [{ personId: 'p-dan', name: 'Dan Roux', position: 1, captain: false, checked: false }],
  };

  it('leaves out this team’s members as edited, and names another team’s', () => {
    const ben = person('p-ben', 'Ben', null);
    const people = [ANNA, ben, DAN];
    expect(memberCandidates(people, form('3'), [lyon, paris], 'team-1', 'roux')).toEqual([
      { person: ANNA, team: null },
      { person: DAN, team: 'Paris Steel' },
    ]);
    // Ben removed from the form is offered again, though the list still holds him on this team.
    expect(
      memberCandidates(people, withoutMember(form('3'), 'p-ben'), [lyon, paris], 'team-1', 'ben'),
    ).toEqual([{ person: ben, team: null }]);
  });
});
