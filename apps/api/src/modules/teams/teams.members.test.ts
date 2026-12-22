/**
 * The members write: a team's size, seats, Reserves and Captain saved in one database call (0291
 * `replace_team_members`, slice 1c-2a calls 2 to 5), and each refusal said by name.
 *
 * The story: Lyon Blades (Team Longsword, Event A) has 3 seats. Ben Petit is a Person of Event A;
 * Zoé is a Person of Event B. Paris Steel is another team of the Tournament.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { ReplaceTeamMembersDto } from './dto/teams.dto';
import { TeamsService } from './teams.service';

const EV_A = '11111111-1111-4111-8111-111111111111';
const EV_B = '22222222-2222-4222-8222-222222222222';
const T_A = '55555555-5555-4555-8555-555555555555';
const T_B = '66666666-6666-4666-8666-666666666666';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ANNA = '77777777-7777-4777-8777-777777777777';
const BEN = '88888888-8888-4888-8888-888888888888';
const ZOE = '99999999-9999-4999-8999-999999999999';
const USER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // the editor who saves
const TEAM_COLUMNS = 'id, tournament_id, name, slug, size, seed, color, logo_url';
const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, ' +
  'is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

const lyon = {
  id: LYON,
  tournament_id: T_A,
  name: 'Lyon Blades',
  slug: 'lyon-blades',
  size: 3,
  seed: 1,
  color: 'red',
  logo_url: null,
  team_slots: [
    {
      id: 'slot-anna',
      position: 1,
      person_id: ANNA,
      is_captain: true,
      retired_at: null,
      persons: { given_name: 'Anna', family_name: 'Martin', global_person_id: 'g-anna' },
    },
  ],
};
const paris = { ...lyon, id: PARIS, tournament_id: T_B, name: 'Paris Sabres', team_slots: [] };

/** A bout of `team` as red, in `status`. */
const bout = (team: string, status: string) => ({
  id: `m-${team}-${status}`,
  red_team_id: team,
  blue_team_id: OTHER,
  status,
});

const BODY: ReplaceTeamMembersDto = {
  size: 3,
  seats: [{ position: 1, personId: ANNA }],
  reserves: [BEN],
  captainPersonId: ANNA,
  // Lyon as the editor's screen loaded it.
  expected: { size: 3, members: [{ personId: ANNA, position: 1, captain: true }] },
};

/** A refusal of 0291, as supabase-js hands it over. */
const raised = (code: string, message: string, details: string | null = null): ChainResult => ({
  data: null,
  error: { code, message, details, hint: null } as never,
});

const ok: ChainResult = { data: null, error: null };

function setup(seeds: Record<string, TableSeed> = {}, answer: ChainResult = ok) {
  const db = mockSupabase(
    {
      tournaments: {
        rows: [
          { id: T_A, event_id: EV_A, team_rules: [] },
          { id: T_B, event_id: EV_B, team_rules: [] },
        ],
      },
      teams: { rows: [paris, lyon] },
      matches: { rows: [] },
      persons: {
        rows: [
          { id: BEN, event_id: EV_A, given_name: 'Ben', family_name: 'Petit' },
          { id: ZOE, event_id: EV_B, given_name: 'Zoé', family_name: 'Blanc' },
        ],
      },
      team_slots: { rows: [] },
      ...seeds,
    },
    { replace_team_members: () => answer },
  );
  return { db, teams: new TeamsService({ service: db.service } as never, {} as never) };
}

async function refusalOf(promise: Promise<unknown>, kind: new (...args: never[]) => Error) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(kind);
  return (error as ConflictException).getResponse();
}

describe('replaceMembers', () => {
  it('sends the whole roster in one call, a Reserve with no seat, and answers the team as read after', async () => {
    const { db, teams } = setup();
    const saved = await teams.replaceMembers(T_A, LYON, BODY, USER);

    expect(db.rpc.mock.calls).toEqual([
      [
        'replace_team_members',
        {
          p_team_id: LYON,
          p_size: 3,
          p_members: [
            { person_id: ANNA, position: 1, is_captain: true },
            { person_id: BEN, position: null, is_captain: false },
          ],
          p_ratings: [],
          p_accepts: [],
          p_expected: { size: 3, members: [{ person_id: ANNA, position: 1, is_captain: true }] },
        },
      ],
    ]);
    expect(saved).toMatchObject({ id: LYON, size: 3, unchecked: true });
    expect(saved.members).toEqual([
      { personId: ANNA, name: 'Anna Martin', position: 1, captain: true, checked: true },
    ]);
    expect(selectsFor(db.from, 'teams')).toEqual([TEAM_COLUMNS, ROSTER_SELECT, ROSTER_SELECT]);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([
      ['id', [LYON]],
      ['id', [LYON]],
    ]);
  });

  it("answers the team's verdict on its Tournament's team rules, as judged after the save", async () => {
    // The body's one Reserve meets the rule; the roster read after holds none (the double).
    const rules = [{ kind: 'reserves', max: 1 }];
    const ruled = { id: T_A, event_id: EV_A, weapon: 'longsword', team_rules: rules };
    const { teams } = setup({
      tournaments: { rows: [ruled] },
      team_member_ratings: { rows: [] },
      team_rule_exceptions: { rows: [] },
    });
    const saved = await teams.replaceMembers(T_A, LYON, BODY, USER);
    expect(saved.composition).toMatchObject({
      verdict: 'meets',
      findings: [{ kind: 'reserves', status: 'meets', numbers: { count: 0, max: 1 } }],
    });
    expect(saved.ratingsNotRead).toBe(false);
  });

  // The double ignores an rpc payload: its keys are held to the function's own parameters.
  it("names the function's own parameters (0291)", async () => {
    const { db, teams } = setup();
    await teams.replaceMembers(T_A, LYON, BODY, USER);
    const [, args] = db.rpc.mock.calls[0]!;
    expect(Object.keys(args ?? {}).sort()).toEqual(
      lastFunctionParams('replace_team_members').sort(),
    );
  });

  it("answers 404 for another Tournament's team, and calls nothing", async () => {
    const { db, teams } = setup();
    await refusalOf(teams.replaceMembers(T_A, PARIS, BODY, USER), NotFoundException);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('refuses a size change once a bout of the team has started, as red or blue', async () => {
    const blue = { ...bout(OTHER, 'running'), blue_team_id: LYON };
    for (const started of [
      bout(LYON, 'running'),
      bout(LYON, 'paused'),
      bout(LYON, 'completed'),
      blue,
    ]) {
      const { db, teams } = setup({ matches: { rows: [started] } });
      const bigger = { ...BODY, size: 4 };
      expect(
        await refusalOf(teams.replaceMembers(T_A, LYON, bigger, USER), ConflictException),
        started.id,
      ).toMatchObject({ reason: 'team_size_locked' });
      expect(db.rpc).not.toHaveBeenCalled();
    }
  });

  it('changes the size while its bouts are scheduled or voided, or another team runs', async () => {
    const rows = [bout(LYON, 'scheduled'), bout(LYON, 'voided'), bout(PARIS, 'running')];
    const { db, teams } = setup({ matches: { rows } });
    await teams.replaceMembers(T_A, LYON, { ...BODY, size: 4 }, USER);
    expect(db.rpc.mock.calls[0]![1]).toMatchObject({ p_size: 4 });
  });

  // Design call 10: the members do not change while one of the team's Matches is running.
  it('refuses any change while a bout of the team runs or is paused, as red or blue', async () => {
    const blue = { ...bout(OTHER, 'paused'), blue_team_id: LYON };
    for (const running of [bout(LYON, 'running'), bout(LYON, 'paused'), blue]) {
      const { db, teams } = setup({ matches: { rows: [running] } });
      expect(
        await refusalOf(teams.replaceMembers(T_A, LYON, BODY, USER), ConflictException),
        running.id,
      ).toEqual({
        reason: 'team_bout_running',
        message: 'A bout of this team is running, so its members cannot change now.',
      });
      expect(db.rpc).not.toHaveBeenCalled();
      expect(selectsFor(db.from, 'matches')).toEqual([
        'id, match_number_label, status, red_team_id, blue_team_id',
      ]);
      expect(filtersFor(db.from, 'matches', 'or')).toEqual([
        [`red_team_id.in.(${LYON}),blue_team_id.in.(${LYON})`],
      ]);
    }
  });

  it('changes the members between bouts: a completed bout does not stop it', async () => {
    const { db, teams } = setup({ matches: { rows: [bout(LYON, 'completed')] } });
    await teams.replaceMembers(T_A, LYON, BODY, USER);
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });
});

describe('replaceMembers refusals, by name with their params', () => {
  const refused = async (answer: ChainResult, seeds: Record<string, TableSeed> = {}) => {
    const { db, teams } = setup(seeds, answer);
    const body = await refusalOf(teams.replaceMembers(T_A, LYON, BODY, USER), ConflictException);
    return { db, body };
  };

  it('a seat above the size names the seat, the size and the Person, read in the Event', async () => {
    const detail = JSON.stringify({ size: 3, personId: BEN, position: 4 });
    const { db, body } = await refused(
      raised('23514', 'team_seat_above_size: a Slot number is above the size', detail),
    );
    expect(body).toEqual({
      reason: 'team_seat_above_size',
      message: 'A named seat is above the size: empty it first.',
      params: { seat: 4, size: 3, personName: 'Ben Petit' },
    });
    // The members check's read (no rule: nothing more), then the refusal's own.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'event_id, weapon, team_rules, ruleset_config',
      'event_id',
    ]);
    expect(selectsFor(db.from, 'persons')).toEqual(['given_name, family_name']);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([
      ['id', BEN],
      ['event_id', EV_A],
    ]);
  });

  it('another team holding the Person names that team and the Person', async () => {
    const detail = JSON.stringify({ personId: BEN, teamId: OTHER, teamName: 'Paris Steel' });
    const { body } = await refused(
      raised('23514', 'team_member_elsewhere: a named Person is on another team', detail),
    );
    expect(body).toMatchObject({
      reason: 'team_member_elsewhere',
      params: { teamName: 'Paris Steel', personName: 'Ben Petit' },
    });
  });

  it('never names a Person of another Event', async () => {
    const detail = JSON.stringify({ personId: ZOE, teamId: OTHER, teamName: 'Paris Steel' });
    const { body } = await refused(
      raised('23514', 'team_member_elsewhere: a named Person is on another team', detail),
    );
    expect(body).toMatchObject({ params: { teamName: 'Paris Steel' } });
    expect((body as { params: object }).params).not.toHaveProperty('personName');
  });

  it('more than 10 seats and Reserves names the two counts', async () => {
    const detail = JSON.stringify({ size: 8, reserves: 3 });
    const { body } = await refused(
      raised('23514', 'team_members_cap: the Slots and Reserves are more than 10', detail),
    );
    expect(body).toEqual({
      reason: 'team_members_cap',
      message: 'A team has at most 10 seats and reserves together.',
      params: { size: 8, reserves: 3 },
    });
  });

  it.each([
    ['team_member_gone: a named Person no longer exists', 'team_member_gone'],
    ['team_member_of_event: a named Person is of another Event', 'team_member_of_event'],
  ])('%s names nobody, and reads no name', async (message, reason) => {
    const { db, body } = await refused(raised('23514', message, JSON.stringify({ personId: ZOE })));
    expect(body).toMatchObject({ reason, params: {} });
    expect(queriedTables(db.from)).not.toContain('persons');
  });

  it('a detail that is not JSON names nothing, and still says the reason', async () => {
    const { body } = await refused(raised('23514', 'team_members_cap: over 10', 'not json'));
    expect(body).toMatchObject({ reason: 'team_members_cap', params: {} });
  });

  // Two teams take Ben at once: each passes the function's check, the unique index refuses one.
  it('the race on one team per Person reads the clash for its names', async () => {
    const clash = { tournament_id: T_A, team_id: OTHER, person_id: BEN, retired_at: null };
    const { db, body } = await refused(
      raised(
        '23505',
        'duplicate key value violates unique constraint "team_slots_one_team_per_person"',
        'Key (tournament_id, person_id)=(…) already exists.',
      ),
      {
        team_slots: {
          rows: [
            { ...clash, teams: { name: 'Paris Steel' } },
            // Lyon's own row is no clash.
            { ...clash, team_id: LYON, person_id: ANNA, teams: { name: 'Lyon Blades' } },
          ],
        },
      },
    );
    expect(body).toMatchObject({
      reason: 'team_member_elsewhere',
      params: { teamName: 'Paris Steel', personName: 'Ben Petit' },
    });
    expect(selectsFor(db.from, 'team_slots')).toEqual(['person_id, teams(name)']);
    expect(filtersFor(db.from, 'team_slots', 'eq')).toEqual([['tournament_id', T_A]]);
    expect(filtersFor(db.from, 'team_slots', 'in')).toEqual([['person_id', [ANNA, BEN]]]);
    expect(filtersFor(db.from, 'team_slots', 'neq')).toEqual([['team_id', LYON]]);
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([['retired_at', null]]);
  });

  it('the race names nobody once the other team changed since', async () => {
    const { body } = await refused(
      raised(
        '23505',
        'duplicate key value violates unique constraint "team_slots_one_team_per_person"',
      ),
    );
    expect(body).toMatchObject({ reason: 'team_member_elsewhere', params: {} });
  });

  it('a Person deleted after the checks fails the key of the note of 0311: team_member_gone', async () => {
    const { body } = await refused(
      raised(
        '23503',
        'insert or update on table "bout_name_arrivals" violates foreign key constraint "bout_name_arrivals_person_id_fkey"',
      ),
    );
    expect(body).toEqual({
      reason: 'team_member_gone',
      message: 'A Person you named was deleted: reload the team.',
      params: {},
    });
  });

  it('the team deleted during the save is a 404', async () => {
    const { teams } = setup(
      {},
      raised(
        '23514',
        'team_not_found: the team no longer exists',
        JSON.stringify({ teamId: LYON }),
      ),
    );
    await refusalOf(teams.replaceMembers(T_A, LYON, BODY, USER), NotFoundException);
  });

  it('any other refusal is the 400 database_refused, never the database text', async () => {
    quietFailedCalls();
    const { teams } = setup({}, raised('23514', 'some_other_check: something else'));
    expect(
      await refusalOf(teams.replaceMembers(T_A, LYON, BODY, USER), BadRequestException),
    ).toEqual({
      code: 'database_refused',
      message: 'The database refused this request.',
    });
  });

  it('a fault of the call is a 500 in our words', async () => {
    quietFailedCalls();
    const { teams } = setup({}, raised('XX000', 'something else'));
    const error = await teams.replaceMembers(T_A, LYON, BODY, USER).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toMatch(/^the call of replace_team_members: .*XX000/);
  });
});
