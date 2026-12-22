import { describe, expect, it } from 'vitest';
import { LYON_A, P, PARIS_B } from './team-drafts.fixtures';
import { askOf, build, draftOf, refusalsOf, wordsOf, type World } from './teams-save.fixtures';
import type { TeamAsk } from './teams-save-draft';

/**
 * What an ask makes of the teams (slice S9, rulings 1080.3 to 1080.5): whoever is not named keeps their place,
 * the whole team comes out, and where somebody goes is asked and never decided. Lyon A: Marc (Captain), Paul,
 * Hugo, and Anna in reserve. Paris B: Léa, Tom, and seat 3 empty.
 */
const lyon = (over: Partial<TeamAsk>) => askOf(LYON_A, 'Lyon A', over);
const paris = (over: Partial<TeamAsk>) => askOf(PARIS_B, 'Paris B', over);
const nice = (over: Partial<TeamAsk> = {}) => askOf(null, 'Nice', over);
const seat = (n: number, personId: string) => ({ seat: n, personId });

describe('the team a draft shows after its change', () => {
  it('a swap of two people between two teams: each change, and both teams whole', async () => {
    const { teams } = wordsOf(
      await draftOf(
        {},
        lyon({ remove: [P.paul], seats: [seat(2, P.tom)] }),
        paris({ remove: [P.tom], seats: [seat(2, P.paul)] }),
      ),
    );
    expect(teams).toMatchObject([
      {
        team: 'Lyon A',
        isNew: false,
        joins: [{ name: 'Tom Berger', seat: 2 }],
        leaves: [{ name: 'Paul Petit', seat: 2 }],
        moves: [],
        after: {
          seats: [
            { seat: 1, person: { name: 'Marc Duval' } },
            { seat: 2, person: { name: 'Tom Berger' } },
            { seat: 3, person: { name: 'Hugo Blanc' } },
          ],
          reserves: [{ name: 'Anna Costa' }],
          captain: { name: 'Marc Duval' },
        },
      },
      {
        team: 'Paris B',
        joins: [{ name: 'Paul Petit', seat: 2 }],
        after: { seats: [{}, {}, { seat: 3, person: null }], captain: null },
        notFullyChecked: true,
      },
    ]);
  });

  it('a new team: the people on the seats from 1, and a Reserve', async () => {
    const people = [P.nils, P.zoe];
    const draft = await draftOf({}, nice({ people, reservesAdd: [P.jeanLyon], captain: P.zoe }));
    expect(wordsOf(draft).teams[0]).toMatchObject({
      team: 'Nice',
      isNew: true,
      joins: [
        { name: 'Nils Faure', seat: 1 },
        { name: 'Zoé Lambert', seat: 2 },
        // Another person of the Event has that name.
        { name: 'Jean Martin', club: 'Lyon AMHE', seat: null },
      ],
      captain: { before: null, after: { name: 'Zoé Lambert' } },
      after: { seats: [{}, {}, { seat: 3, person: null }] },
      inNoPool: false,
    });
  });

  it('a Reserve given a seat leaves the Reserves, and the seat holder named there takes the place', async () => {
    const draft = await draftOf({}, lyon({ seats: [seat(3, P.anna)], reservesAdd: [P.hugo] }));
    expect(wordsOf(draft).teams[0]).toMatchObject({
      joins: [],
      leaves: [],
      moves: [
        { name: 'Anna Costa', from: null, to: 3 },
        { name: 'Hugo Blanc', from: 3, to: null },
      ],
    });
  });

  it.each<[string, string, Partial<TeamAsk>]>([
    ['a Reserve', 'Anna Costa', { remove: [P.anna], reservesRemove: [P.anna] }],
    ['a seat holder', 'Paul Petit', { remove: [P.paul], reservesRemove: [P.paul] }],
  ])('%s taken off the team and off the Reserves leaves it, once', async (_, name, ask) => {
    const [team] = wordsOf(await draftOf({}, lyon(ask))).teams;
    expect(team).toMatchObject({ joins: [], leaves: [{ name }], moves: [] });
  });

  it('a Captain who leaves is said, and nobody replaces them', async () => {
    const draft = await draftOf({}, lyon({ remove: [P.marc] }));
    expect(wordsOf(draft).teams[0]).toMatchObject({
      leaves: [{ name: 'Marc Duval', seat: 1 }],
      captain: { before: { name: 'Marc Duval' }, after: null },
      after: { captain: null, seats: [{ seat: 1, person: null }, {}, {}] },
    });
  });

  it('a name, a colour and a seed: the team stays as it is, whole', async () => {
    const draft = await draftOf({}, lyon({ newName: 'Lyon Lions', color: 'red', seed: 2 }));
    expect(draft.teams[0]).toMatchObject({ savesRoster: false, newName: 'Lyon Lions' });
    expect(wordsOf(draft).teams[0]).toMatchObject({
      team: 'Lyon A',
      newName: 'Lyon Lions',
      color: { before: null, after: 'red' },
      seed: { before: null, after: 2 },
      after: { seats: [{ person: { name: 'Marc Duval' } }, {}, {}] },
    });
  });

  it('a full team is checked against the referees, but for a member with no profile', async () => {
    const swap = [
      lyon({ remove: [P.paul], seats: [seat(2, P.nils)] }),
      paris({ seats: [seat(3, P.paul)] }),
    ];
    const checked = async (world: World) =>
      wordsOf(await draftOf(world, ...swap)).teams.map((team) => team.notFullyChecked);
    expect(await checked({})).toEqual([false, false]);
    // A Reserve counts too.
    expect(await checked({ people: { anna: { global_person_id: null } } })).toEqual([true, false]);
  });

  it('the weapon of each seat, a new team in no Pool, and the referees who may move', async () => {
    const world = { drawn: true, tournament: { seat_weapons: ['Longsword', null, 'Sabre'] } };
    const { teams } = wordsOf(
      await draftOf(world, nice({ people: [P.nils] }), paris({ seats: [seat(3, P.zoe)] })),
    );
    expect(teams[0]!.after.seats).toEqual([
      { seat: 1, weapon: 'Longsword', person: { name: 'Nils Faure' } },
      { seat: 2, person: null },
      { seat: 3, weapon: 'Sabre', person: null },
    ]);
    expect(teams.map(({ inNoPool, mayMoveReferees }) => [inNoPool, mayMoveReferees])).toEqual([
      [true, false],
      [false, true],
    ]);
  });
});

describe('a referee duty that a change of the team can take away', () => {
  it.each<[string, Partial<TeamAsk>, boolean]>([
    // Marc and Paul trade seats: the database writes both anew, and looks at their duties again.
    ['two members trade seats', { seats: [seat(1, P.paul), seat(2, P.marc)] }, true],
    ['a Reserve takes a seat', { seats: [seat(3, P.anna)], reservesAdd: [P.hugo] }, true],
    ['the Captain alone changes', { captain: P.paul }, false],
    ['somebody leaves', { remove: [P.anna] }, false],
  ])('%s', async (_, ask, may) => {
    const [team] = wordsOf(await draftOf({ drawn: true }, lyon(ask))).teams;
    expect(team!.mayMoveReferees).toBe(may);
    const [undrawn] = wordsOf(await draftOf({}, lyon(ask))).teams;
    expect(undrawn!.mayMoveReferees).toBe(false);
  });
});

/** Each case: the ask, in a world, and what is said. Ruling 1080.5: a question is never answered here. */
const REFUSED: [string, World, TeamAsk[], RegExp][] = [
  [
    'a seat holder displaced and named nowhere',
    {},
    [lyon({ seats: [seat(3, P.nils)] })],
    /^Hugo Blanc has seat 3 of Lyon A, which this takes: does Hugo Blanc leave the team, or become a Reserve\?/,
  ],
  [
    'a size that shrinks under somebody',
    {},
    [lyon({ size: 2 })],
    /^Hugo Blanc has seat 3 of Lyon A, which this takes/,
  ],
  [
    'a person on another team',
    {},
    [lyon({ remove: [P.paul], seats: [seat(2, P.tom)] })],
    /^Tom Berger is on Paris B: take them off it in the same draft, with `remove` on that team\.$/,
  ],
  [
    // Lyon A is in the list, and Paul stays on it: nobody took him off.
    'a person who stays on another team of the list',
    {},
    [lyon({ captain: P.anna }), paris({ seats: [seat(3, P.paul)] })],
    /^Paul Petit is on Lyon A: take them off it in the same draft, with `remove` on that team\.$/,
  ],
  [
    'a person on a team that is out',
    { paris: { seats: ['lea', 'tom'], over: { out_status: 'withdrawn' } } },
    [nice({ people: [P.tom] })],
    /^Tom Berger is on Paris B \(withdrawn, and its people still count as on it\): take them off it/,
  ],
  [
    'a person given two teams',
    {},
    [nice({ people: [P.nils] }), paris({ seats: [seat(3, P.nils)] })],
    /^Nils Faure is given a place in two teams \(Nice, Paris B\)\.$/,
  ],
  [
    'a person given two places in a team',
    {},
    [paris({ seats: [seat(3, P.nils)], reservesAdd: [P.nils] })],
    /^Nils Faure is given two places in Paris B/,
  ],
  [
    'a seat given to two people',
    {},
    [paris({ seats: [seat(3, P.nils), seat(3, P.zoe)] })],
    /^Seat 3 of Paris B is given to two people\.$/,
  ],
  [
    'a seat above the size',
    {},
    [paris({ seats: [seat(4, P.nils)] })],
    /^Paris B has 3 seats, so it has no seat 4/,
  ],
  [
    'more people than seats',
    {},
    [nice({ size: 2, people: [P.nils, P.zoe, P.jeanLyon] })],
    /^3 people for the 2 seats of Nice: ask who is a Reserve/,
  ],
  [
    'more than ten seats and Reserves',
    {},
    [lyon({ size: 10 })],
    /^Lyon A would have 10 seats and 1 in reserve: a team has at most 10/,
  ],
  [
    'somebody taken off who is not on it',
    {},
    [paris({ remove: [P.marc] })],
    /^Marc Duval is not on Paris B/,
  ],
  [
    'a seat holder taken off the Reserves',
    {},
    [lyon({ reservesRemove: [P.marc] })],
    /^Marc Duval is not a Reserve of Lyon A\.$/,
  ],
  [
    'a Captain who is not on it after the change',
    {},
    [lyon({ remove: [P.marc], captain: P.marc })],
    /^Marc Duval is not on Lyon A after this change, so they cannot be its Captain\.$/,
  ],
  [
    'a name another team has, spelled another way',
    {},
    [lyon({ newName: 'PÀRIS b' })],
    /^Another team has the name PÀRIS b already/,
  ],
  [
    'a new team with a name there is',
    {},
    [askOf(null, 'lyon a')],
    /^There is a team lyon a already/,
  ],
  [
    'a name that holds an address',
    {},
    [lyon({ newName: 'marie@example.org' })],
    /^A name of a team cannot hold an email address/,
  ],
  [
    'more teams than the maximum',
    { tournament: { max_participants: 3 } },
    [nice(), askOf(null, 'Metz')],
    /^This Tournament takes at most 3 teams and has 2: 2 more do not fit/,
  ],
  [
    'a new team with no size',
    { tournament: { team_default_size: null } },
    [nice()],
    /^This Tournament has no team size: ask how many seats Nice has/,
  ],
  [
    'people and seats both',
    {},
    [nice({ people: [P.nils], seats: [seat(2, P.zoe)] })],
    /^For Nice, give `people` or `seats`, not both\.$/,
  ],
  ['people for a team there is', {}, [paris({ people: [P.nils] })], /^`people` is for a new team/],
  ['a new team that somebody leaves', {}, [nice({ remove: [P.nils] })], /^Nice is a new team/],
  [
    'an acceptance on a new team with nobody',
    {},
    [nice({ accept: ['club_same'] })],
    /^Nice has nobody on it yet, so it breaks no rule to accept/,
  ],
  [
    'no change at all',
    {},
    [lyon({ newName: 'Lyon A' })],
    /^Nothing changes for Lyon A: leave it out\.$/,
  ],
  [
    'a Match of the team that runs',
    { matches: [{ id: 'm-1', red_team_id: PARIS_B, blue_team_id: 'x', status: 'running' }] },
    [paris({ seats: [seat(3, P.nils)] })],
    /^A Match of Paris B is running/,
  ],
  [
    'a new size once the team fought',
    {
      matches: [
        {
          id: 'm-1',
          red_team_id: PARIS_B,
          blue_team_id: 'x',
          status: 'completed',
          started_at: 'x',
          end_reason: null,
        },
      ],
    },
    [paris({ size: 4 })],
    /^Paris B has fought a Match, so its size cannot change any more\.$/,
  ],
];

describe('an ask that is refused', () => {
  it.each(REFUSED)('%s', async (_, world, asks, words) => {
    const refusals = await refusalsOf(world, ...asks);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatch(words);
  });

  it('says every problem of the list at once, a running Match too', async () => {
    const matches = [{ id: 'm-1', red_team_id: LYON_A, blue_team_id: 'x', status: 'running' }];
    const refusals = await refusalsOf(
      { matches },
      lyon({ seats: [seat(3, P.nils)] }),
      paris({ seats: [seat(4, P.zoe)], newName: 'Nice' }),
      nice(),
    );
    expect(refusals.map((words) => words.slice(0, 24))).toEqual([
      'Hugo Blanc has seat 3 of',
      'Paris B has 3 seats, so ',
      'Another team has the nam',
      'There is a team Nice alr',
      'A Match of Lyon A is run',
    ]);
  });

  it('a team that is not there any more is no draft, and no new team', async () => {
    expect(await build({}, [askOf(P.nils, 'Lille', { people: [] })])).toEqual({ gone: true });
  });

  it('two teams may swap their names', async () => {
    const { teams } = await draftOf({}, lyon({ newName: 'Paris B' }), paris({ newName: 'Lyon A' }));
    expect(teams.map(({ name, newName }) => [name, newName])).toEqual([
      ['Lyon A', 'Paris B'],
      ['Paris B', 'Lyon A'],
    ]);
  });
});
