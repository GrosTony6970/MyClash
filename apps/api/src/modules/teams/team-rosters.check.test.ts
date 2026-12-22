/**
 * The check of several teams (`TeamRostersService.check`, ruling 1080.2): each part of a team has its own
 * questions, a refusal has a code and names who it is about in `params`, and what a draft would keep of
 * it names nobody (ruling 1080.8).
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  BROKEN,
  changed,
  checking,
  FROM_ONE_CLUB,
  made,
  people,
  refusalOf,
  SHOWN,
  WORLD,
} from './team-rosters.fixtures';
import type { NewTeamToSave, StoredTeamToSave } from './team-rosters.types';
import {
  bout,
  LYON,
  NANTES,
  P,
  PARIS,
  rosterRead,
  setup,
  shown,
  snapshotOf,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

type List = Array<StoredTeamToSave | NewTeamToSave>;
const swap = (world: World): List => [
  changed(world, LYON, people(['anna', 'paul', 'chloe'])),
  changed(world, PARIS, people(['ben', 'rose'])),
];

/** Each refusal: its code and `params`, and the words a draft keeps. */
const REFUSALS: Array<[string, World, List, string, Record<string, unknown>]> = [
  ['a team that is gone', WORLD, [{ teamId: NANTES, name: 'Nice' }], 'team_not_found', {}],
  [
    'a team listed twice',
    WORLD,
    [
      { teamId: LYON, name: 'Nice' },
      { teamId: LYON, seed: 1 },
    ],
    'team_twice',
    { team: 'Lyon' },
  ],
  [
    'a name taken, but for its accent',
    WORLD,
    [made('Pàris')],
    'team_name_taken',
    { team: 'Pàris', name: 'Pàris' },
  ],
  [
    'a stored team given a name taken: called by the one it has',
    WORLD,
    [{ teamId: LYON, name: 'Paris' }],
    'team_name_taken',
    { team: 'Lyon', name: 'Paris' },
  ],
  [
    'two new teams of one name',
    WORLD,
    [made('Tours'), made('tours')],
    'team_name_taken',
    { team: 'Tours', name: 'Tours' },
  ],
  [
    'a new team over the cap: an out team leaves its place',
    {
      ...WORLD,
      tournament: { max_participants: 2 },
      teams: [...WORLD.teams, { id: NANTES, size: 3, seats: [], out: 'withdrawn' }],
    },
    [made('Tours')],
    'teams_full',
    { inCount: 2, added: 1, cap: 2 },
  ],
  [
    'a new team with no size anywhere',
    WORLD,
    [made('Tours', { size: undefined })],
    'team_size_required',
    { team: 'Tours' },
  ],
  [
    'a roster that is not the one read',
    WORLD,
    [changed(WORLD, LYON, people(['anna']), { expected: rosterRead(WORLD, PARIS) })],
    'team_changed',
    { team: 'Lyon' },
  ],
  [
    'a roster with none read',
    WORLD,
    [changed(WORLD, LYON, people(['anna']), { expected: undefined })],
    'team_changed',
    { team: 'Lyon' },
  ],
  [
    'a seat given twice',
    WORLD,
    [
      made('Tours', {
        roster: {
          ...people([]),
          seats: [
            { position: 2, personId: P.david },
            { position: 2, personId: P.eva },
          ],
        },
      }),
    ],
    'team_seat_twice',
    { team: 'Tours', seat: 2 },
  ],
  [
    'more seats than the size',
    WORLD,
    [made('Tours', { size: 1, roster: people(['david', 'eva']) })],
    'team_seat_above_size',
    { team: 'Tours', seat: 2, size: 1 },
  ],
  [
    'more than 10 with the Reserves',
    WORLD,
    [made('Tours', { size: 10, roster: people([], ['david']) })],
    'team_members_cap',
    { team: 'Tours', size: 10, reserves: 1 },
  ],
  [
    'a Captain who is no member',
    WORLD,
    [made('Tours', { roster: people(['david'], [], 'eva') })],
    'team_captain_not_member',
    { team: 'Tours' },
  ],
  [
    'a person twice in the list',
    WORLD,
    [made('Tours', { roster: people(['david']) }), made('Nice', { roster: people([], ['david']) })],
    'team_person_twice',
    { team: 'Nice', personName: 'david Test' },
  ],
  [
    'a person on a team the list does not save',
    WORLD,
    [{ teamId: PARIS, name: 'Nice' }, changed(WORLD, LYON, people(['anna', 'paul']))],
    'team_member_elsewhere',
    { team: 'Lyon', personName: 'paul Test', teamName: 'Paris' },
  ],
  [
    'a person on an out team',
    { teams: [WORLD.teams[0]!, { ...WORLD.teams[1]!, out: 'withdrawn' }] },
    [changed(WORLD, LYON, people(['anna', 'paul']))],
    'team_member_elsewhere',
    { team: 'Lyon', personName: 'paul Test', teamName: 'Paris' },
  ],
  [
    'a person no longer on the Event',
    { ...WORLD, people: { eva: { event_id: 'another-event' } } },
    [made('Tours', { roster: people(['eva']) })],
    'team_member_gone',
    { team: 'Tours' },
  ],
  [
    'an acceptance on a new team with nobody',
    { ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } },
    [made('Tours', { accept: [SHOWN] })],
    'team_accept_nobody',
    { team: 'Tours' },
  ],
  [
    'a Match of the team that runs',
    { ...WORLD, matches: [bout(LYON, 'running')] },
    [changed(WORLD, LYON, people(['anna']))],
    'team_bout_running',
    { team: 'Lyon' },
  ],
  [
    'a new size once the team fought',
    { ...WORLD, matches: [{ ...bout(LYON, 'completed'), started_at: 'x', end_reason: null }] },
    [changed(WORLD, LYON, people(['anna', 'ben', 'chloe', 'david']), { size: 4 })],
    'team_size_locked',
    { team: 'Lyon' },
  ],
];

describe('each refusal of a list', () => {
  it.each(REFUSALS)('%s', async (_, world, teams, code, params) => {
    const refusal = await checking(world, teams);
    expect(refusal).toMatchObject({ code });
    expect(refusal?.['params'] ?? {}).toEqual(params);
    expect(refusal!.kept).not.toMatch(/Test|Lyon|Paris|Pàris|Tours|Nice|[0-9a-f]{8}-/);
  });

  it('an individual Tournament, and one that is gone', async () => {
    const individual = { ...WORLD, tournament: { entrant_kind: 'individual' } };
    expect(await checking(individual, [])).toMatchObject({ code: 'entrant_kind_mismatch' });
    const { rosters } = setup(WORLD);
    const gone = await refusalOf(rosters.check(NANTES, [], USER));
    expect(gone).toMatchObject({ status: 404, code: 'tournament_not_found' });
    expect(gone!.kept).not.toContain(NANTES);
  });

  it('new teams whose size a `size` rule refuses, beside a team that breaks another: one list', async () => {
    const world = {
      teams: [...WORLD.teams, { id: NANTES, size: 2, seats: [] }],
      tournament: { team_rules: [{ kind: 'size', min: 3, max: 5 }, FROM_ONE_CLUB] },
    };
    const refusal = await checking(world, [
      made('Tours', { size: 2 }),
      made('Nice', { size: 2, roster: people(['david']) }),
      made('Metz', { roster: people(['hugo', 'ines', 'eva']) }),
      made('Brest'),
      // A stored team of that size, given a seed: its size is not asked.
      { teamId: NANTES, seed: 1 },
    ]);
    expect(refusal).toMatchObject({ code: 'team_composition', status: 409 });
    const size = { kind: 'size', status: 'breaks', acceptable: false };
    expect(refusal!['teams']).toMatchObject([
      { at: 0, team: 'Tours', findings: [size] },
      { at: 1, team: 'Nice', findings: [size, { kind: 'club_same' }] },
      { at: 2, team: 'Metz', findings: [{ kind: 'club_same' }] },
    ]);
    expect(refusal).not.toHaveProperty('findings');
  });
});

describe('what a part of a team asks', () => {
  it('a swap of two people, and a swap of two names, are taken', async () => {
    expect(await checking(WORLD, swap(WORLD))).toBeNull();
    const names = [
      { teamId: LYON, name: 'Paris' },
      { teamId: PARIS, name: 'Lyon' },
    ];
    expect(await checking(WORLD, names)).toBeNull();
  });

  // The review's three stories (M5): the tab takes each, so the list does.
  it('a new name while the team fights', async () => {
    const world = { ...WORLD, matches: [bout(LYON, 'running')] };
    expect(await checking(world, [{ teamId: LYON, name: 'Lyon Lions' }])).toBeNull();
  });
  it('a seed on a team that breaks a rule nobody accepted', async () => {
    const { db, rosters } = setup(BROKEN);
    expect(await refusalOf(rosters.check(T, [{ teamId: LYON, seed: 2 }], USER))).toBeNull();
    expect(selectsFor(db.from, 'matches')).toEqual([]);
  });
  it('an acceptance alone during a Match of the team', async () => {
    const { rosters } = setup({ ...BROKEN, matches: [bout(LYON, 'running')] });
    const asked = { teamId: LYON, expected: rosterRead(BROKEN, LYON), accept: [SHOWN] };
    const { teams } = await rosters.check(T, [asked], USER);
    expect(teams[0]!.accepts).toMatchObject([
      { kind: 'club_same', status: 'breaks', accepted_by_user_id: USER },
    ]);
  });

  it.each([
    ['another count', [shown('club_same', { best: 1, min: 3 })], LYON, 'team_finding_changed'],
    ['another roster', [SHOWN], PARIS, 'team_changed'],
    ['a rule there is not', [shown('women', { count: 0, min: 1 })], LYON, 'team_rule_holds'],
  ])('an acceptance alone of %s is refused', async (_, accept, read, code) => {
    const asked = { teamId: LYON, expected: rosterRead(BROKEN, read), accept };
    expect(await checking(BROKEN, [asked])).toMatchObject({ code, params: { team: 'Lyon' } });
  });

  it('an acceptance alone with no roster read is refused', async () => {
    const refusal = await checking(BROKEN, [{ teamId: LYON, accept: [SHOWN] }]);
    expect(refusal).toMatchObject({ code: 'team_changed', params: { team: 'Lyon' } });
  });

  it('two people who swap their seats once the team fought: the size stays, so its lock is not asked', async () => {
    const fought = { ...bout(LYON, 'completed'), started_at: 'x', end_reason: null };
    const world = { ...WORLD, matches: [fought] };
    const list = [changed(world, LYON, people(['ben', 'anna', 'chloe']))];
    expect(await checking(world, list)).toBeNull();
  });

  it('a team whose name does not change is not asked for it', async () => {
    const world = { teams: [...WORLD.teams, { id: NANTES, size: 3, seats: [] }] };
    const { tables, rosters } = setup(world);
    tables.teams[2]!['name'] = 'LYON';
    expect(await refusalOf(rosters.check(T, [{ teamId: LYON, name: 'Lyon' }], USER))).toBeNull();
  });

  it('a swap in a Tournament over its cap', async () => {
    const world = { ...WORLD, tournament: { max_participants: 1 } };
    expect(await checking(world, swap(world))).toBeNull();
  });

  it('reads the people of the list on this Event only', async () => {
    const { db, rosters } = setup(WORLD);
    await rosters.check(T, swap(WORLD), USER);
    expect(selectsFor(db.from, 'persons')).toEqual(['id, given_name, family_name']);
    const sent = [P.anna, P.paul, P.chloe, P.ben, P.rose];
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([['id', sent]]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([
      ['event_id', '11111111-1111-4111-8111-111111111111'],
    ]);
  });
});

describe('the Team rules of a list', () => {
  it('names every team that breaks one, with who breaks it, in one refusal', async () => {
    const world = { ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } };
    const refusal = await checking(world, [
      ...swap(world),
      made('Tours', { roster: people(['hugo', 'ines', 'farid']) }),
    ]);
    expect(refusal).toMatchObject({ code: 'team_composition', status: 409 });
    const teams = refusal!['teams'] as Array<{ team: string; findings: unknown[] }>;
    expect(teams.map(({ team }) => team)).toEqual(['Lyon', 'Paris']);
    expect(teams[0]!.findings).toMatchObject([
      { kind: 'club_same', status: 'breaks', numbers: { best: 2, min: 3 }, acceptable: true },
    ]);
    expect(refusal!.kept).toBe('A team breaks a team rule of its Tournament.');
  });

  it('a women rule names nobody', async () => {
    // Nobody said a gender: the rule misses three people, and the answer does not say who.
    const world = { ...WORLD, tournament: { team_rules: [{ kind: 'women', min: 1 }] } };
    const list = [changed(world, LYON, people(['anna', 'ben', 'chloe']))];
    const { teams } = await setup(world).rosters.check(T, list, USER);
    expect(teams[0]!.composition?.findings).toMatchObject([
      { kind: 'women', status: 'missing', reason: 'gender_unknown', personIds: [] },
    ]);
  });

  it('a new team that breaks one is taken with the finding shown, and no stored row is read', async () => {
    const { db, rosters } = setup({ ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } });
    const team = made('Tours', { roster: people(['david', 'hugo', 'eva']) });
    expect(await refusalOf(rosters.check(T, [team], USER))).toMatchObject({
      code: 'team_composition',
    });
    const accept = [SHOWN];
    const { teams } = await rosters.check(T, [{ ...team, accept }], USER);
    expect(teams[0]!.accepts).toMatchObject([
      { kind: 'club_same', status: 'breaks', accepted_by_user_id: USER },
    ]);
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual([]);
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual([]);
  });

  it('a new team under a rating rule: its people are rated today, and no frozen row is read', async () => {
    const rule = { kind: 'member_rating', max: 1900, unratedAs: 1000 };
    const { db, rosters } = setup({
      ...WORLD,
      tournament: { team_rules: [rule] },
      snapshot: snapshotOf({ david: 1700 }),
    });
    const { teams } = await rosters.check(T, [made('Tours', { roster: people(['david']) })], USER);
    expect(teams[0]!.ratings).toEqual([{ person_id: P.david, weapon: 'longsword', rating: 1700 }]);
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual([]);
  });

  it('rules that cannot be read refuse no roster, and the answer says so', async () => {
    const { rosters } = setup({ ...WORLD, tournament: { team_rules: 'broken' } });
    const checked = await rosters.check(T, swap(WORLD), USER);
    expect(checked.rulesUnreadable).toBe(true);
    expect(checked.teams.map((team) => team.composition)).toEqual([null, null]);
  });
});
