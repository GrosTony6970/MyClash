import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { databaseFailed } from '../../common/database-failed';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { EVENT_CHANGED } from './event-actions';
import {
  mockSupabaseFrom,
  resetHarness,
  service,
  teamOwners,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import { DRAFTS, EVENT } from './organizer-ai-assistant.row-drafts.fixtures';
import { TOURNAMENT_OVER } from './registrations-add-action';
import { LYON_A, P, PARIS_B } from './team-drafts.fixtures';
import { TEAMS_CHANGED_MEANWHILE, teamsAction } from './teams-save-action';
import type { TeamAsk } from './teams-save-draft';
import { readTeamsGround } from './teams-save-ground';
import { applying, askOf, draftOf, rostersOf, teamWorld, type World } from './teams-save.fixtures';

/**
 * `save_teams` in the draft engine (slice S9, ruling 1080), through the real owners of the teams over seeded
 * rows: what the yes writes, what refuses it as "not as shown", and what a refused write leaves behind.
 */
beforeEach(() => {
  resetHarness();
  Object.assign(teamOwners, { teams: {}, teamRosters: {} });
});

const seat = (n: number, personId: string) => ({ seat: n, personId });
const SWAP = [
  askOf(LYON_A, 'Lyon A', { remove: [P.paul], seats: [seat(2, P.tom)] }),
  askOf(PARIS_B, 'Paris B', { remove: [P.tom], seats: [seat(2, P.paul)] }),
];
const ONE_CLUB: World = { tournament: { team_rules: [{ kind: 'club_same', min: 3 }] } };
const teamsWritten = (world: ReturnType<typeof applying>) =>
  world.db.rpc.mock.calls.filter(([name]) => name === 'save_teams');

describe('the Apply of a draft of teams', () => {
  it('writes both teams of a swap in one call, over the rosters of the words', async () => {
    const world = applying(await draftOf({}, ...SWAP));
    await expect(world.apply()).resolves.toMatchObject({ status: 'applied' });
    expect(rostersOf(world.rows)).toEqual({
      'Lyon A': ['1 Marc*', '2 Tom', '3 Hugo', 'R Anna'],
      'Paris B': ['1 Léa', '2 Paul'],
    });
    const member = (person_id: string, position: number | null, is_captain = false) => ({
      person_id,
      position,
      is_captain,
    });
    expect(teamsWritten(world)).toEqual([
      [
        'save_teams',
        {
          p_tournament_id: TOURNAMENT_1,
          p_teams: [
            {
              id: LYON_A,
              expected: {
                size: 3,
                members: [
                  member(P.marc, 1, true),
                  member(P.paul, 2),
                  member(P.hugo, 3),
                  member(P.anna, null),
                ],
              },
              size: 3,
              members: [
                member(P.marc, 1, true),
                member(P.tom, 2),
                member(P.hugo, 3),
                member(P.anna, null),
              ],
              ratings: [],
              accepts: [],
            },
            {
              id: PARIS_B,
              expected: { size: 3, members: [member(P.lea, 1), member(P.tom, 2)] },
              size: 3,
              members: [member(P.lea, 1), member(P.paul, 2)],
              ratings: [],
              accepts: [],
            },
          ],
        },
      ],
    ]);
  });

  it('makes a new team and renames another, and sends no roster for the name alone', async () => {
    const world = applying(
      await draftOf(
        {},
        askOf(null, 'Nice', { people: [P.nils, P.zoe], captain: P.nils, color: 'red' }),
        askOf(PARIS_B, 'Paris B', { newName: 'Paris Lions', seed: 1 }),
      ),
    );
    await world.apply();
    expect(rostersOf(world.rows)).toMatchObject({
      Nice: ['1 Nils*', '2 Zoé'],
      'Paris Lions': ['1 Léa', '2 Tom'],
    });
    const [, args] = teamsWritten(world)[0]! as [string, { p_teams: object[] }];
    expect(args.p_teams).toMatchObject([
      { name: 'Nice', slug: 'nice', size: 3, color: 'red' },
      { id: PARIS_B, name: 'Paris Lions', seed: 1 },
    ]);
    expect(Object.keys(args.p_teams[1]!).sort()).toEqual(['id', 'name', 'seed']);
  });

  it('accepts the rule the words said, and writes the one line of the audit', async () => {
    const nils = askOf(LYON_A, 'Lyon A', {
      remove: [P.paul],
      seats: [seat(2, P.nils)],
      accept: ['club_same'],
    });
    const world = applying(await draftOf(ONE_CLUB, nils), ONE_CLUB);
    await world.apply();
    expect(world.rows.exceptions).toMatchObject([
      { team_id: LYON_A, kind: 'club_same', status: 'breaks' },
    ]);
    const [, args] = teamsWritten(world)[0]! as [string, { p_teams: object[] }];
    expect(args.p_teams).toMatchObject([
      { accepts: [{ kind: 'club_same', status: 'breaks', accepted_by_user_id: 'user-1' }] },
    ]);
    const lines = writesTo(world.db, 'audit_log').map(({ row }) => row as Record<string, unknown>);
    expect(lines.filter(({ action }) => action === 'tournament.team_rules.accept')).toHaveLength(1);
  });
});

/** What moved between the words and the yes. */
const MOVED: [string, World, World][] = [
  [
    'somebody came onto a team by hand',
    {},
    { lyon: { seats: ['marc', 'paul', 'hugo'], captain: 'marc' } },
  ],
  [
    'the Captain changed',
    {},
    { lyon: { seats: ['marc', 'paul', 'hugo'], reserves: ['anna'], captain: 'paul' } },
  ],
  ['a team was renamed', {}, { paris: { seats: ['lea', 'tom'], over: { name: 'Paris Lions' } } }],
  ['a person was renamed', {}, { people: { hugo: { family_name: 'Noir' } } }],
  ['the Tournament was renamed', {}, { tournament: { name: 'Team Cup' } }],
  ['the Tournament takes Fighters now', {}, { tournament: { entrant_kind: 'individual' } }],
  [
    'a Match of a team started',
    {},
    { matches: [{ id: 'm-1', red_team_id: LYON_A, blue_team_id: 'x', status: 'running' }] },
  ],
  ['the Pools were drawn', {}, { drawn: true }],
  ['a rule came that a team breaks', {}, ONE_CLUB],
];

describe('the Apply of a draft of teams that no longer fits', () => {
  it.each(MOVED)('%s: "ask again", and nothing is written', async (_, before, now) => {
    const world = applying(await draftOf(before, ...SWAP), now);
    await expect(world.apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(teamsWritten(world)).toEqual([]);
    expect(world.db.writes).toEqual([]);
  });

  // The same limit with another person over it is another finding (ruling 1080.6).
  it('the accepted rule is broken by somebody else now: "ask again"', async () => {
    const rule = { kind: 'member_rating', max: 1600, unratedAs: 1700 };
    const rated = (who: 'lea' | 'tom'): World => ({
      tournament: { team_rules: [rule] },
      people: { [who]: { hema_ratings_id: 'hr-1' } },
    });
    const zoe = askOf(PARIS_B, 'Paris B', { seats: [seat(3, P.zoe)], accept: ['member_rating'] });
    const world = applying(await draftOf(rated('lea'), zoe), rated('tom'));
    await expect(world.apply()).rejects.toMatchObject({ response: { code: 'event_changed' } });
    expect(world.db.writes).toEqual([]);
  });

  it.each(['completed', 'archived'])('the Tournament is %s: it says so', async (status) => {
    const world = applying(await draftOf({}, ...SWAP), { tournament: { status } });
    await expect(world.apply()).rejects.toMatchObject({ response: TOURNAMENT_OVER });
    expect(world.db.writes).toEqual([]);
  });
});

/** Ruling 1080.8: a failed draft keeps its message, in its row and in the audit log. */
describe('a save the owner refuses after the yes', () => {
  const refusing = async (error: unknown) => {
    const world = applying(await draftOf({}, ...SWAP));
    const save = vi.fn().mockRejectedValue(error);
    const { check } = world.owners.teamRosters;
    Object.assign(teamOwners, {
      teamRosters: { check: check.bind(world.owners.teamRosters), save },
    });
    return world;
  };
  /** A coded refusal of the owner's: a plain \`HttpException\`, of no class. */
  const elsewhere = (status: number) =>
    new HttpException(
      {
        code: 'team_member_elsewhere',
        message: 'A Person you named is on another team of this Tournament.',
        params: { personName: 'Tom Berger', teamName: 'Nice' },
      },
      status,
    );

  it.each([409, 404])('names nobody in the draft and in the audit log (%s)', async (status) => {
    const world = await refusing(elsewhere(status));
    const refusal = await world.apply().catch((error: HttpException) => error.getResponse());
    expect(refusal).toMatchObject({
      ...TEAMS_CHANGED_MEANWHILE,
      params: { reason: 'team_member_elsewhere', personName: 'Tom Berger', teamName: 'Nice' },
    });
    const failed = writesTo(world.db, DRAFTS).at(-1)!.row as Record<string, unknown>;
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed['error']).toContain(TEAMS_CHANGED_MEANWHILE.message);
    const audit = writesTo(world.db, 'audit_log').map(({ row }) => row);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify([failed, audit])).not.toMatch(/Tom|Berger|Nice|Lyon A|club/);
  });

  it('a database that failed is a failure, never "changed meanwhile"', async () => {
    quietFailedCalls();
    const world = await refusing(databaseFailed('the call of save_teams', { code: '22P02' }));
    await expect(world.apply()).rejects.not.toMatchObject({
      response: { code: TEAMS_CHANGED_MEANWHILE.code },
    });
  });
});

it('a rule accepted already is said, and is not accepted a second time', async () => {
  const nils = askOf(LYON_A, 'Lyon A', {
    remove: [P.paul],
    seats: [seat(2, P.nils)],
    accept: ['club_same'],
  });
  const world = applying(await draftOf(ONE_CLUB, nils), ONE_CLUB);
  await world.apply();
  const db = world.db.service as never;
  const ground = (await readTeamsGround(db, world.owners, EVENT, TOURNAMENT_1))!;
  const again = (over: Partial<TeamAsk>) =>
    teamsAction({ db, owners: world.owners, actorUserId: 'user-1' }, ground, [
      askOf(LYON_A, 'Lyon A', { seed: 1, ...over }),
    ]);
  expect(await again({ accept: ['club_same'] })).toMatchObject({
    refusals: [expect.stringMatching(/^Nothing to accept on Lyon A for club_same/)],
  });
  expect(await again({})).toMatchObject({
    action: { teams: [{ rules: [{ kind: 'club_same', accepted: 'before' }] }] },
  });
});

describe('the save of a draft of teams', () => {
  it('is of its Tournament, and its actions are never edited', async () => {
    const { db } = teamWorld();
    mockSupabaseFrom.mockImplementation((table: string) => db.from(table));
    const action = await draftOf({}, ...SWAP);
    await service().createDraftFromAction(EVENT, 'user-1', [action], { source: 'mcp' });
    expect(writesTo(db, DRAFTS)[0]!.row).toMatchObject({
      draft_type: 'teams_save',
      status: 'ready',
      tournament_id: TOURNAMENT_1,
    });
    // A new one closes the older ones of its own Tournament only (review M4).
    const closing = writesTo(db, DRAFTS)[1]!;
    expect(closing.row).toMatchObject({ status: 'rejected' });
    expect(closing.filters).toContainEqual(
      expect.objectContaining({ args: ['tournament_id', TOURNAMENT_1] }),
    );
  });

  it.each([
    ['33 teams', 33, 0, 'At most 32 teams in one draft'],
    ['201 people', 21, 10, 'At most 200 people in one draft of teams'],
  ])('refuses %s', async (_, teams, people, words) => {
    const { db } = teamWorld();
    mockSupabaseFrom.mockImplementation((table: string) => db.from(table));
    const action = await draftOf({}, askOf(null, 'Nice', { people: [P.nils] }));
    const [one] = action.teams;
    const many = Array.from({ length: teams }, () => ({
      ...one!,
      ask: { ...one!.ask, people: Array.from({ length: people }, () => P.nils) },
    }));
    const draft = await service().createDraftFromAction(
      EVENT,
      'user-1',
      [{ ...action, teams: many }],
      { source: 'mcp' },
    );
    expect(draft).toMatchObject({ status: 'failed', validationState: { errors: [words] } });
  });
});
