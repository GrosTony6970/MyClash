/**
 * The save of several teams (`TeamRostersService.save`, ruling 1080.2): the check, then one call of
 * `save_teams` (0346) with only what changes, and what each refusal of the database answers. The double
 * refuses what the real function refuses (`save-teams.fixtures.ts`).
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, writesTo } from '../../common/testing/supabase-chain';
import {
  BROKEN,
  changed,
  FROM_ONE_CLUB,
  made,
  people,
  refusalOf,
  SHOWN,
  WORLD,
} from './team-rosters.fixtures';
import type { NewTeamToSave, StoredTeamToSave } from './team-rosters.types';
import {
  frozen,
  LYON,
  NANTES,
  P,
  PARIS,
  rosterRead,
  setup,
  snapshotOf,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

type List = Array<StoredTeamToSave | NewTeamToSave>;
type Slot = { position: number | null; person_id: string; is_captain: boolean };

const SWAP: List = [
  changed(WORLD, LYON, people(['anna', 'paul'], ['chloe'], 'anna')),
  changed(WORLD, PARIS, people(['ben', 'rose'])),
];
const calls = (world: ReturnType<typeof setup>) => world.db.rpc.mock.calls;
/** Each team by name: who holds which Slot. */
const rostersOf = ({ tables }: ReturnType<typeof setup>) =>
  Object.fromEntries(
    tables.teams.map((team) => [
      team['name'],
      (team['team_slots'] as Slot[]).map((slot) => [slot.position, slot.person_id]),
    ]),
  );

describe('the call', () => {
  it('sends the whole roster of each team, the one read, and nothing that does not change', async () => {
    const world = setup(WORLD);
    const saved = await world.rosters.save(T, SWAP, USER);
    const row = (id: string, position: number | null, captain = false) => ({
      person_id: id,
      position,
      is_captain: captain,
    });
    expect(calls(world)).toEqual([
      [
        'save_teams',
        {
          p_tournament_id: T,
          p_teams: [
            {
              id: LYON,
              expected: { size: 3, members: [row(P.anna, 1), row(P.ben, 2), row(P.chloe, 3)] },
              size: 3,
              members: [row(P.anna, 1, true), row(P.paul, 2), row(P.chloe, null)],
              ratings: [],
              accepts: [],
            },
            {
              id: PARIS,
              expected: { size: 3, members: [row(P.paul, 1), row(P.rose, 2)] },
              size: 3,
              members: [row(P.ben, 1), row(P.rose, 2)],
              ratings: [],
              accepts: [],
            },
          ],
        },
      ],
    ]);
    expect(saved).toEqual([
      { teamId: LYON, name: 'Lyon', ratingsNotRead: false },
      { teamId: PARIS, name: 'Paris', ratingsNotRead: false },
    ]);
    expect(rostersOf(world)).toMatchObject({
      Lyon: [
        [1, P.anna],
        [2, P.paul],
        [null, P.chloe],
      ],
      Paris: [
        [1, P.ben],
        [2, P.rose],
      ],
    });
  });

  it('a name, a colour and a seed go alone: no roster, and null is sent as null', async () => {
    const world = setup(WORLD);
    const list = [
      { teamId: LYON, name: 'Lyon Lions' },
      { teamId: PARIS, color: null, seed: 4 },
    ];
    await world.rosters.save(T, list, USER);
    expect(calls(world)[0]![1]!['p_teams']).toEqual([
      { id: LYON, name: 'Lyon Lions' },
      { id: PARIS, color: null, seed: 4 },
    ]);
  });

  it('two new teams whose names slug alike get two slugs, of the Tournament’s size', async () => {
    const world = setup({ ...WORLD, tournament: { team_default_size: 4 } });
    const list = [
      made('Tours Un', { size: undefined, color: 'red' }),
      made('Tours-Un', { roster: people(['david']) }),
    ];
    const saved = await world.rosters.save(T, list, USER);
    expect(calls(world)[0]![1]!['p_teams']).toMatchObject([
      { name: 'Tours Un', slug: 'tours-un', size: 4, color: 'red' },
      { name: 'Tours-Un', slug: 'tours-un-2', size: 3, members: [{ person_id: P.david }] },
    ]);
    expect(saved.map((team) => team.name)).toEqual(['Tours Un', 'Tours-Un']);
  });

  it('freezes the rating of who is new on a team, and of nobody who stays', async () => {
    const world = setup({
      ...WORLD,
      tournament: { team_rules: [{ kind: 'member_rating', max: 1900, unratedAs: 1000 }] },
      ratings: [frozen(LYON, 'anna', 'longsword', 1500), frozen(LYON, 'chloe', 'longsword', 1400)],
      snapshot: snapshotOf({ anna: 1800, paul: 1600 }),
    });
    await world.rosters.save(T, SWAP, USER);
    const [lyon] = calls(world)[0]![1]!['p_teams'] as Array<{ ratings: unknown }>;
    expect(lyon!.ratings).toEqual([{ person_id: P.paul, weapon: 'longsword', rating: 1600 }]);
  });
});

describe('an acceptance', () => {
  const alone: List = [{ teamId: LYON, expected: rosterRead(BROKEN, LYON), accept: [SHOWN] }];

  it('alone: its row and the roster read, no member; one audit line with no person', async () => {
    const world = setup(BROKEN);
    await world.rosters.save(T, alone, USER);
    const [lyon] = calls(world)[0]![1]!['p_teams'] as Array<Record<string, unknown>>;
    expect(Object.keys(lyon!).sort()).toEqual(['accepts', 'expected', 'id']);
    expect(world.exceptions).toMatchObject([{ team_id: LYON, kind: 'club_same' }]);
    expect(writesTo(world.db, 'audit_log').map((write) => write.row)).toEqual([
      {
        actor_user_id: USER,
        action: 'tournament.team_rules.accept',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { team: 'Lyon', kinds: ['club_same'] },
      },
    ]);
  });

  it('of a team renamed in the same call: the audit line has its new name', async () => {
    const world = setup(BROKEN);
    await world.rosters.save(T, [{ ...alone[0]!, name: 'Lyon Lions' } as StoredTeamToSave], USER);
    expect(writesTo(world.db, 'audit_log').map((write) => write.row)).toMatchObject([
      { payload_json: { team: 'Lyon Lions' } },
    ]);
  });

  it('of what is accepted already sends the team with nothing to write', async () => {
    const world = setup(BROKEN);
    await world.rosters.save(T, alone, USER);
    await world.rosters.save(T, alone, USER);
    expect(calls(world)[1]![1]!['p_teams']).toEqual([{ id: LYON }]);
  });

  it('of a new team: the row is the new team’s, and so is the audit line', async () => {
    const world = setup({ ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } });
    const team = made('Tours', { roster: people(['david', 'hugo', 'eva']), accept: [SHOWN] });
    const [saved] = await world.rosters.save(T, [team], USER);
    expect(world.exceptions).toMatchObject([{ team_id: saved!.teamId, kind: 'club_same' }]);
    expect(writesTo(world.db, 'audit_log').map((write) => write.row)).toMatchObject([
      { payload_json: { team: 'Tours', kinds: ['club_same'] } },
    ]);
  });
});

/** A refusal of the database after the check passed: another save came first. */
describe('refused by the database', () => {
  const answering = (error: Record<string, unknown>, world: World = WORLD) => {
    const answer = () => ({ data: null, error: error as never });
    return setup({ ...world, rpc: { save_teams: answer } });
  };
  const raised = (message: string, detail: Record<string, unknown> = {}) => ({
    code: '23514',
    message,
    details: JSON.stringify(detail),
  });

  it.each([
    [
      'two saves waiting on each other',
      { code: '40P01', message: 'deadlock' },
      'teams_save_busy',
      {},
    ],
    [
      'a team changed',
      raised('team_changed: other', { teamId: LYON }),
      'team_changed',
      { team: 'Lyon' },
    ],
    [
      'a team deleted',
      raised('team_not_found: gone', { teamId: PARIS }),
      'team_not_found',
      { team: 'Paris' },
    ],
    [
      'the last place taken',
      raised('teams_full: cap', { inCount: 3, new: 1, cap: 3 }),
      'teams_full',
      { inCount: 3, added: 1, cap: 3 },
    ],
    ['a Tournament of the other kind', raised('teams_not_team: x'), 'entrant_kind_mismatch', {}],
    [
      'a name taken',
      { code: '23505', message: 'unique constraint "teams_tournament_name_key"' },
      'team_name_taken',
      {},
    ],
    [
      'a person taken by another team',
      raised('team_member_elsewhere: x', { personId: P.paul, teamName: 'Nice' }),
      'team_member_elsewhere',
      { personName: 'paul Test', teamName: 'Nice' },
    ],
    [
      'a person deleted at that moment',
      {
        code: '23503',
        message:
          'insert or update on table "bout_name_arrivals" violates foreign key constraint "bout_name_arrivals_person_id_fkey"',
      },
      'team_member_gone',
      {},
    ],
  ])('%s', async (_, error, code, params) => {
    const world = answering(error);
    const refusal = await refusalOf(world.rosters.save(T, SWAP, USER));
    expect(refusal).toMatchObject({ code });
    expect(refusal!['params'] ?? {}).toEqual(params);
    expect(refusal!.kept).not.toMatch(/Test|Lyon|Paris|Nice|[0-9a-f]{8}-/);
    expect(calls(world)).toHaveLength(1);
    expect(world.db.writes).toEqual([]);
  });

  it('a person taken at that moment: the clash is looked for outside the list', async () => {
    // Paul's row on Paris is his place of now, which the list moves; Ben is on Nice since a moment ago.
    const slot = (name: 'paul' | 'ben', team: string, teamName: string) => ({
      id: `slot-${name}`,
      tournament_id: T,
      team_id: team,
      person_id: P[name],
      retired_at: null,
      teams: { name: teamName },
    });
    const seated = [slot('paul', PARIS, 'Paris'), slot('ben', NANTES, 'Nice')];
    const error = { code: '23505', message: '"team_slots_one_team_per_person"' };
    const world = answering(error, { ...WORLD, seated });
    expect(await refusalOf(world.rosters.save(T, SWAP, USER))).toMatchObject({
      code: 'team_member_elsewhere',
      params: { personName: 'ben Test', teamName: 'Nice' },
    });
    expect(filtersFor(world.db.from, 'team_slots', 'not')).toEqual([
      ['team_id', 'in', `(${LYON},${PARIS})`],
    ]);
  });

  it('a slug lost at that moment is picked again, once', async () => {
    const lost = { code: '23505', message: '"teams_tournament_slug_key"' };
    const world = answering(lost);
    const refusal = await refusalOf(world.rosters.save(T, [made('Tours')], USER));
    expect(refusal).toMatchObject({ code: 'teams_save_busy' });
    expect(calls(world)).toHaveLength(2);
  });

  it('a roster saved between the check and the write is not undone', async () => {
    const world = setup(WORLD);
    const save = world.tables;
    // Another organiser takes Chloé off Lyon while the list is judged.
    const check = world.rosters.check.bind(world.rosters);
    world.rosters.check = async (...args) => {
      const checked = await check(...args);
      (save.teams[0]!['team_slots'] as Slot[]).pop();
      return checked;
    };
    const refusal = await refusalOf(world.rosters.save(T, SWAP, USER));
    expect(refusal).toMatchObject({ code: 'team_changed', params: { team: 'Lyon' } });
    expect(rostersOf(world)['Paris']).toEqual([
      [1, P.paul],
      [2, P.rose],
    ]);
  });
});
