/**
 * Who is the erased person in the stored actions of a draft, and what stands in their place (ruling
 * 1067). Paul Martin is erased: a roster row, a profile and a Registration are their ids.
 */
import { describe, expect, it } from 'vitest';
import { sameNameKey } from '../identity/same-name';
import { readableAddPeople } from '../organizer-ai-assistant/people-add-action';
import { readableRoster } from '../organizer-ai-assistant/referee-roster-draft';
import { idsBesideTheirName, namesBesideTheirIds, withoutPerson } from './draft-name-walk';

const ROW = '3b1f6c1e-0a55-4c2e-9a10-000000000001';
const PROFILE = '3b1f6c1e-0a55-4c2e-9a10-000000000002';
const ENTRY = '3b1f6c1e-0a55-4c2e-9a10-000000000003';
const OTHER = '3b1f6c1e-0a55-4c2e-9a10-000000000009';
const DELETED = '3b1f6c1e-0a55-4c2e-9a10-00000000000a';
const MARKER = 'Removed profile 1a2b3c4d';

const paul = {
  marker: MARKER,
  ids: new Set([ROW, PROFILE, ENTRY]),
  names: new Set([sameNameKey({ givenName: 'Paul', familyName: 'Martin' })!]),
  hemaRatingsIds: new Set(['1234']),
  goneIds: new Set([DELETED]),
};
const erase = (actions: unknown) => withoutPerson(actions, paul);

describe('the erased person in a draft, by an id', () => {
  it('loses the name and the club at any depth, whatever the kind; the others keep theirs', () => {
    const anna = { personId: OTHER, name: 'Anna Blanc', club: 'Lyon' };
    // A kind nobody has made yet: the walk asks what an object holds.
    const action = (person: unknown) => ({
      kind: 'seat_teams',
      name: 'Longsword Open',
      teams: [{ team: 'Lyon A', seats: [{ who: [anna, person] }] }],
    });
    // Renamed on the Event since the draft: the id finds them all the same.
    const before = { personId: ROW, name: 'Pol Martin', club: 'Lyon', seed: 3 };
    expect(erase([action(before)])).toEqual({
      actions: [action({ personId: ROW, name: MARKER, seed: 3 })],
      isNamed: true,
    });
  });

  it.each([
    ['their roster row', { personId: ROW }],
    ['their profile, as a referee', { personId: PROFILE }],
    ['their Registration, taken out', { registrationId: ENTRY }],
    ['their Registration, in a round’s draw', { entrantId: ENTRY }],
    ['an id in capitals', { personId: ROW.toUpperCase() }],
  ])('%s', (_, id) => {
    const { actions } = erase([{ kind: 'x', people: [{ ...id, name: 'Pol Martin', club: null }] }]);
    expect(actions).toEqual([{ kind: 'x', people: [{ ...id, name: MARKER }] }]);
  });

  it('a namesake with another personId keeps the name and the club', () => {
    const namesake = [
      { kind: 'register', entrants: [{ personId: OTHER, name: 'Paul Martin', club: 'Lille' }] },
    ];
    expect(erase(namesake)).toEqual({ actions: namesake, isNamed: false });
  });

  it('an id nobody has any more goes by the whole name, wherever it is', () => {
    const deleted = { personId: DELETED.toUpperCase(), name: 'Paul Martin', club: 'Lyon' };
    const else_ = { personId: DELETED, name: 'Anna Blanc', club: 'Lyon' };
    expect(erase([{ kind: 'x', seats: [{ who: deleted }, { who: else_ }] }]).actions).toEqual([
      {
        kind: 'x',
        seats: [{ who: { personId: deleted.personId, name: MARKER } }, { who: else_ }],
      },
    ]);
  });

  it('the ids to ask about stand beside their name, and are not theirs', () => {
    const action = {
      kind: 'x',
      people: [
        { personId: ROW, name: 'Paul Martin' },
        { personId: OTHER.toUpperCase(), name: 'MARTIN Paul' },
        { personId: DELETED, name: 'Anna Blanc' },
        { registrationId: ENTRY, name: 'Paul Martin' },
      ],
    };
    expect(idsBesideTheirName([action], paul)).toEqual([OTHER]);
  });

  it('the names to learn stand beside an id of theirs, and none is a Tournament’s', () => {
    const actions = [
      { kind: 'assign_referee', userId: PROFILE, name: 'Longsword Open' },
      {
        kind: 'x',
        people: [
          { personId: ROW, name: 'Paul Martn' },
          { registrationId: ENTRY, givenName: 'Paulo', familyName: 'Martin' },
          { personId: OTHER, name: 'Anna Blanc' },
        ],
      },
    ];
    expect(namesBesideTheirIds(actions, paul)).toEqual(['Paul Martn', 'Paulo Martin']);
  });

  it('an action that is about them by an id says so, and is not rewritten', () => {
    const action = [{ kind: 'assign_referee', userId: PROFILE, role: 'table', name: 'Open' }];
    expect(erase(action)).toEqual({ actions: action, isNamed: true });
  });

  it('somebody whose name was never stored gets none', () => {
    const { actions } = erase([{ kind: 'x', told: [{ personId: PROFILE }] }]);
    expect(actions).toEqual([{ kind: 'x', told: [{ personId: PROFILE }] }]);
  });
});

describe('the erased person in a draft, by the whole name where there is no id', () => {
  it('a person to add loses both names, the club and the HEMA Ratings id', () => {
    const { actions, isNamed } = erase([
      {
        kind: 'add_people',
        people: [
          {
            givenName: 'PAUL',
            familyName: 'Màrtin',
            club: 'Lyon',
            hemaRatingsId: '42',
            hasEmail: true,
          },
          { givenName: 'Paul', familyName: 'Martin-Dupont', club: 'Lyon' },
        ],
        skipped: [{ name: 'Martin Paul', club: 'Lyon', reason: 'already_on_roster' }],
        newClubs: [{ name: 'Lyon' }],
      },
    ]);
    expect(isNamed).toBe(true);
    expect(actions).toEqual([
      {
        kind: 'add_people',
        people: [
          { givenName: MARKER, familyName: '', hasEmail: true },
          { givenName: 'Paul', familyName: 'Martin-Dupont', club: 'Lyon' },
        ],
        skipped: [{ name: MARKER, reason: 'already_on_roster' }],
        newClubs: [{ name: 'Lyon' }],
      },
    ]);
  });

  it('a person to add whose name is typed wrong goes by the HEMA Ratings id', () => {
    const { actions } = erase([
      {
        kind: 'add_people',
        people: [
          { givenName: 'Paul', familyName: 'Martn', hemaRatingsId: '1234' },
          // As a list may write it: a profile stores it with no zero in front.
          { givenName: 'Paul', familyName: 'Martn', hemaRatingsId: ' 01234 ' },
          { givenName: 'Paul', familyName: 'Martn', hemaRatingsId: '12345' },
        ],
      },
    ]);
    const other = { givenName: 'Paul', familyName: 'Martn', hemaRatingsId: '12345' };
    expect(actions).toEqual([
      {
        kind: 'add_people',
        people: [...Array(2).fill({ givenName: MARKER, familyName: '' }), other],
      },
    ]);
  });

  // A sheet that writes 0 for "none", and a profile that holds one: they are not one person.
  it.each(['0', '000', ' 00 '])(
    'a HEMA Ratings number of zeros (%s) is nobody’s',
    (hemaRatingsId) => {
      const people = [{ givenName: 'Zoé', familyName: 'Lambert', hemaRatingsId }];
      const actions = [{ kind: 'add_people', people }];
      const zero = { ...paul, hemaRatingsIds: new Set(['0']) };
      expect(withoutPerson(actions, zero)).toEqual({ actions, isNamed: false });
    },
  );

  it('an entry deleted since goes by its name: nothing says whose the id was', () => {
    const { actions } = erase([
      { kind: 'unregister', entrants: [{ registrationId: OTHER, name: 'Paul Martin', bouts: 2 }] },
    ]);
    expect(actions).toEqual([
      { kind: 'unregister', entrants: [{ registrationId: OTHER, name: MARKER, bouts: 2 }] },
    ]);
  });

  it('somebody skipped at a Registration, and whoever goes on in a draw, on either level', () => {
    const PAUL_MARTIN = { name: 'Paul Martin', club: 'Lyon' };
    const { actions } = erase([
      { kind: 'register', entrants: [], skipped: [{ ...PAUL_MARTIN, reason: 'withdrawn' }] },
      {
        kind: 'draw_pool_round',
        entrantKind: 'individual',
        goOn: [{ entrantId: OTHER, ...PAUL_MARTIN }],
        goOnLower: [{ entrantId: OTHER, ...PAUL_MARTIN }],
      },
    ]);
    const gone = [{ entrantId: OTHER, name: MARKER }];
    expect(actions).toEqual([
      { kind: 'register', entrants: [], skipped: [{ name: MARKER, reason: 'withdrawn' }] },
      { kind: 'draw_pool_round', entrantKind: 'individual', goOn: gone, goOnLower: gone },
    ]);
  });

  // Paul Martin gave their name to a Tournament, a Club, a piste, a Pool and a team.
  it.each([
    ['a Tournament', { kind: 'register', name: 'Paul Martin', entrants: [] }],
    [
      'a Club to say',
      {
        kind: 'add_people',
        people: [],
        newClubs: [{ name: 'Paul Martin', like: 'Paul Martin' }],
        knownClubs: [{ name: 'Paul Martin', is: 'Paul Martin' }],
      },
    ],
    ['a piste', { kind: 'create_lices', lices: [{ name: 'Paul Martin' }] }],
    [
      'a Pool and a team of a draw',
      {
        kind: 'draw_pool_round',
        entrantKind: 'team',
        pools: [{ name: 'Paul Martin' }],
        goOn: [{ entrantId: OTHER, name: 'Paul Martin' }],
      },
    ],
  ])('%s of that name keeps it', (_, action) => {
    expect(erase([action])).toEqual({ actions: [action], isNamed: false });
  });
});

it('the history still reads: the marker is the name in the words of the draft', () => {
  const people = [{ givenName: 'Paul', familyName: 'Martin', club: 'Lyon', hemaRatingsId: '42' }];
  const [added] = erase([{ kind: 'add_people', people }]).actions as Record<string, unknown>[];
  expect(readableAddPeople(added!)).toMatchObject({ people: [{ name: MARKER, club: undefined }] });

  const off = [{ personId: PROFILE, name: 'Paul Martin', club: 'Lyon', duties: 2 }];
  const roster = { kind: 'update_referees', changes: [], off, unchanged: [] };
  const [changed] = erase([roster]).actions as Record<string, unknown>[];
  expect(readableRoster(changed!)).toMatchObject({ off: [{ name: MARKER, duties: 2 }] });
});

it('a second time changes nothing, whichever marker stands there', () => {
  const once = erase([
    {
      kind: 'add_people',
      people: [
        { personId: ROW, name: 'Paul Martin' },
        { givenName: 'Paul', familyName: 'Martin' },
      ],
    },
  ]).actions;
  expect(erase(once).actions).toEqual(once);
  const { actions } = withoutPerson(once, { ...paul, marker: 'Removed profile ffffffff' });
  expect(actions).toEqual(once);
});
