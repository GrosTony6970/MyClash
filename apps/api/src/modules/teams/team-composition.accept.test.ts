/**
 * "Accept as it is" on a team (slice 7a, T7): ruling 1220, Calls 15, 29, 34 and 36. The real
 * `TeamCompositionService` over seeded tables: the team judged by the Teams list's own reader, one
 * upsert of the acceptances, then the audit line.
 *
 * The story: Marc runs a team Tournament (longsword). Lyon, Paris and Nantes are named.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import type { ShownFinding } from '@myclash/types/team-rules';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseChain,
} from '../../common/testing/supabase-chain';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls, warningsOf } from '../../common/testing/quiet-failed-calls';
import { OwnWordsError } from '../../common/log-reason';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { AcceptTeamRulesDto } from './dto/teams.dto';
import {
  bodyOf,
  bout,
  frozen,
  LYON,
  NANTES,
  P,
  PARIS,
  rejectionOf,
  rosterKeyOfBody,
  rosterRead,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const NOW = '2026-12-09T10:00:00.000Z';
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };
const CLUB_SAME_3 = { kind: 'club_same', min: 3 };
const SIZE_3 = { kind: 'size', min: 3, max: 3 };
const FAILED: ChainResult = { data: null, error: { code: '57014', message: 'secret' } as never };
/** The API's own pipe over the accept body, as the controller's route runs it. */
const PIPE = new ZodOrClassValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
const BODY = { type: 'body', metatype: AcceptTeamRulesDto } as const;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

function accept(world: World, findings: ShownFinding[], tournamentId = T, team = LYON) {
  const { db, composition } = setup(world);
  const sent = { findings, expected: rosterRead(world, team) };
  return { db, accepted: composition.accept(tournamentId, team, sent, USER) };
}

type Db = ReturnType<typeof setup>['db'];
/** The rows and the options of each upsert of `team_rule_exceptions`. */
function upsertsOf(db: Db): unknown[][] {
  return db.from.mock.calls.flatMap(([table], index) => {
    const call = db.from.mock.results[index];
    if (table !== 'team_rule_exceptions' || call?.type !== 'return') return [];
    return (call.value as SupabaseChain).upsert.mock.calls as unknown[][];
  });
}

async function conflictOf(promise: Promise<unknown>) {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

/** Nothing written: no acceptance, no audit line. */
function expectNothingWritten(db: Db) {
  expect(upsertsOf(db)).toEqual([]);
  expect(writesTo(db, 'team_rule_exceptions')).toEqual([]);
  expect(writesTo(db, 'audit_log')).toEqual([]);
}

/** Lyon of 3, all rated: 1600 + 1550 + 1500 = 4650 over the cap of 4500. */
const LYON_OVER: World = {
  tournament: { team_rules: [CAP, CLUB_SAME_3] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'] }],
  ratings: [
    frozen(LYON, 'anna', 'longsword', 1600),
    frozen(LYON, 'chloe', 'longsword', 1550),
    frozen(LYON, 'ben', 'longsword', 1500),
  ],
};
/** What Lyon's row shows. */
const OVER_CAP = shown('team_rating_total', { total: 4650, max: 4500, count: 3 });
const LYON_KEY = rosterKeyOfBody(bodyOf(3, ['anna', 'chloe', 'ben']));

describe('Lyon breaks the cap: Marc accepts it as it is', () => {
  it('stores one acceptance with the status, the keys and the user of this read', async () => {
    const { db, accepted } = accept(LYON_OVER, [OVER_CAP]);
    await accepted;
    expect(upsertsOf(db)).toEqual([
      [
        [
          {
            team_id: LYON,
            kind: 'team_rating_total',
            status: 'breaks',
            roster_key: LYON_KEY,
            rule_key: 'team_rating_total|max=4500|unratedAs=1000|count=3',
            accepted_by_user_id: USER,
            accepted_at: NOW,
          },
        ],
        { onConflict: 'team_id,kind' },
      ],
    ]);
  });

  it('writes the audit line: the Tournament, the team by name, the kinds, no person id', async () => {
    const { db, accepted } = accept(LYON_OVER, [OVER_CAP]);
    await accepted;
    expect(writesTo(db, 'audit_log').map((write) => write.row)).toEqual([
      {
        actor_user_id: USER,
        action: 'tournament.team_rules.accept',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { team: 'Lyon', kinds: ['team_rating_total'] },
      },
    ]);
  });

  it('answers the team, its chip accepted', async () => {
    const { accepted } = accept(LYON_OVER, [OVER_CAP]);
    const team = await accepted;
    expect(team).toMatchObject({ id: LYON, name: 'Lyon', size: 3 });
    expect(team.composition).toMatchObject({
      verdict: 'accepted',
      findings: [
        { kind: 'team_rating_total', status: 'breaks', accepted: true },
        { kind: 'club_same', status: 'meets', accepted: false },
      ],
    });
  });

  it('reads the team by its id, then the Teams list’s own reads, each by its whole select', async () => {
    const { db, accepted } = accept(LYON_OVER, [OVER_CAP]);
    await accepted;
    // Each paged read asks for a page of rows, then the empty page that ends it.
    expect(queriedTables(db.from)).toEqual([
      'teams',
      'teams',
      'tournaments',
      'team_member_ratings',
      'team_member_ratings',
      'team_rule_exceptions',
      'persons',
      'persons',
      'team_rule_exceptions',
      'audit_log',
    ]);
    const ROSTER =
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
    expect(selectsFor(db.from, 'teams')).toEqual([ROSTER, ROSTER]);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([
      ['id', [LYON]],
      ['id', [LYON]],
    ]);
    expect(selectsFor(db.from, 'tournaments')).toEqual(['id, weapon, team_rules, ruleset_config']);
    expect(filtersFor(db.from, 'tournaments', 'in')).toEqual([['id', [T]]]);
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual([
      'id, team_id, person_id, weapon, rating',
      'id, team_id, person_id, weapon, rating',
    ]);
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual([
      'id, team_id, kind, status, roster_key, rule_key',
    ]);
    expect(selectsFor(db.from, 'persons')).toEqual(['id, club_id', 'id, club_id']);
  });

  it('accepted already, and the acceptance still holds: no write, no audit line, the chip accepted', async () => {
    const held = {
      id: 'x-cap',
      team_id: LYON,
      kind: 'team_rating_total',
      status: 'breaks',
      roster_key: LYON_KEY,
      rule_key: 'team_rating_total|max=4500|unratedAs=1000|count=3',
    };
    const { db, accepted } = accept({ ...LYON_OVER, exceptions: [held] }, [OVER_CAP]);
    expect((await accepted).composition?.verdict).toBe('accepted');
    expectNothingWritten(db);
  });

  it('a failed write of the acceptance: the database failure, no audit line', async () => {
    quietFailedCalls();
    const { db, composition } = setup(LYON_OVER);
    const made = failCall(db.from, { table: 'team_rule_exceptions', verb: 'upsert' });
    const sent = { findings: [OVER_CAP], expected: rosterRead(LYON_OVER, LYON) };
    const error = await rejectionOf(composition.accept(T, LYON, sent, USER));
    expect(made()).toBe(true);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('the write of team_rule_exceptions'));
    expect(writesTo(db, 'audit_log')).toEqual([]);
  });

  it('a failed audit write: the acceptance stands, and the log says so in words', async () => {
    const said = warningsOf('TeamAcceptanceAudit');
    const { db, accepted } = accept({ ...LYON_OVER, audit: FAILED }, [OVER_CAP]);
    expect((await accepted).composition?.verdict).toBe('accepted');
    expect(upsertsOf(db)).toHaveLength(1);
    expect(said()).toEqual([
      `The acceptance audit of team ${LYON} of Tournament ${T} was not written ` +
        '(query_canceled (57014)): kinds team_rating_total',
    ]);
  });
});

describe('Call 34: Paul has no rating taken, so the cap misses data', () => {
  const paris: World = {
    tournament: { team_rules: [CAP] },
    teams: [{ id: PARIS, size: 3, seats: ['paul', 'rose', 'victor'] }],
    ratings: [frozen(PARIS, 'rose', 'longsword', 1400), frozen(PARIS, 'victor', 'longsword', 1400)],
  };

  const PAUL_NOT_TAKEN = shown(
    'team_rating_total',
    { total: 2800, max: 4500, count: 3 },
    [P.paul],
    'missing',
  );

  it('shown over the cap, and now missing a rating: 409 team_finding_changed', async () => {
    const { db, accepted } = accept(paris, [{ ...PAUL_NOT_TAKEN, status: 'breaks' }], T, PARIS);
    expect((await conflictOf(accepted))['reason']).toBe('team_finding_changed');
    expectNothingWritten(db);
  });

  it("accepted with the finding's own status: missing", async () => {
    const { db, accepted } = accept(paris, [PAUL_NOT_TAKEN], T, PARIS);
    const team = await accepted;
    expect(upsertsOf(db)[0]?.[0]).toMatchObject([
      { team_id: PARIS, kind: 'team_rating_total', status: 'missing' },
    ]);
    expect(team.composition?.findings).toMatchObject([
      { status: 'missing', personIds: [P.paul], accepted: true },
    ]);
  });
});

describe('a women rule (slice 7b): Nantes names three men under "at least 1 woman"', () => {
  const MAN = { gender_category: 'man' };
  const nantes: World = {
    tournament: { team_rules: [{ kind: 'women', min: 1 }] },
    teams: [{ id: NANTES, size: 3, seats: ['hugo', 'ines', 'farid'] }],
    people: { hugo: MAN, ines: MAN, farid: MAN },
  };

  it('the body passes the pipe, and the acceptance of what breaks is stored', async () => {
    const women = shown('women', { count: 0, min: 1 });
    const sent = { findings: [women], expected: rosterRead(nantes, NANTES) };
    const body = (await PIPE.transform(sent, BODY)) as AcceptTeamRulesDto;
    const { db, accepted } = accept(nantes, body.findings, T, NANTES);
    expect((await accepted).composition?.verdict).toBe('accepted');
    expect(upsertsOf(db)).toEqual([
      [
        [
          {
            team_id: NANTES,
            kind: 'women',
            status: 'breaks',
            roster_key: rosterKeyOfBody(bodyOf(3, ['hugo', 'ines', 'farid'])),
            rule_key: 'women|min=1',
            accepted_by_user_id: USER,
            accepted_at: NOW,
          },
        ],
        { onConflict: 'team_id,kind' },
      ],
    ]);
  });
});

describe('what cannot be accepted', () => {
  it('a rule Lyon meets: 409 team_rule_holds, nothing written', async () => {
    const { db, accepted } = accept(LYON_OVER, [shown('club_same', { best: 2, min: 3 })]);
    expect(await conflictOf(accepted)).toEqual({
      reason: 'team_rule_holds',
      message: 'This team breaks no team rule of this kind: there is nothing to accept.',
      kind: 'club_same',
    });
    expectNothingWritten(db);
  });

  it('a Tournament that holds no team rule at all: 409 team_rule_holds, nothing written', async () => {
    const none = { ...LYON_OVER, tournament: { team_rules: [] } };
    const { db, accepted } = accept(none, [OVER_CAP]);
    expect(await conflictOf(accepted)).toEqual({
      reason: 'team_rule_holds',
      message: 'This team breaks no team rule of this kind: there is nothing to accept.',
      kind: 'team_rating_total',
    });
    expectNothingWritten(db);
  });

  it('a rule the Tournament does not hold: 409 team_rule_holds, nothing written', async () => {
    const { db, accepted } = accept(LYON_OVER, [shown('reserves', { count: 2, max: 1 })]);
    expect((await conflictOf(accepted))['reason']).toBe('team_rule_holds');
    expectNothingWritten(db);
  });

  it('stored rules that cannot be read (an archive restored raw): 409, nothing written', async () => {
    const raw = { ...LYON_OVER, tournament: { team_rules: {} } };
    const { db, accepted } = accept(raw, [shown('club_same', { best: 2, min: 3 })]);
    expect(await conflictOf(accepted)).toEqual({
      reason: 'team_rules_unreadable',
      message: 'The stored team rules cannot be read. Save new ones to replace them.',
    });
    expectNothingWritten(db);
  });

  it("another Tournament's team: 404, nothing written", async () => {
    const other = '66666666-6666-4666-8666-666666666666';
    const { db, accepted } = accept(LYON_OVER, [OVER_CAP], other);
    expect(await rejectionOf(accepted)).toBeInstanceOf(NotFoundException);
    expectNothingWritten(db);
  });
});

describe("Call 36: Lyon's size, a size rule 3 to 3 saved after its bouts started", () => {
  const world = (status: string): World => ({
    tournament: { team_rules: [SIZE_3] },
    teams: [{ id: LYON, size: 4, seats: ['anna', 'ben', 'chloe', 'dora'], reserves: ['david'] }],
    matches: [bout(LYON, status)],
  });

  const SIZE_4 = shown('size', { size: 4, min: 3, max: 3 });

  it('a completed Pool bout: size 4 is accepted, the row exactly, the chip accepted', async () => {
    const { db, accepted } = accept(world('completed'), [SIZE_4]);
    const team = await accepted;
    expect(upsertsOf(db)[0]?.[0]).toEqual([
      {
        team_id: LYON,
        kind: 'size',
        status: 'breaks',
        roster_key: rosterKeyOfBody(bodyOf(4, ['anna', 'ben', 'chloe', 'dora'], ['david'])),
        rule_key: 'size|min=3|max=3',
        accepted_by_user_id: USER,
        accepted_at: NOW,
      },
    ]);
    expect(team.composition?.verdict).toBe('accepted');
  });

  it('no bout started (scheduled): 409 team_rule_not_acceptable, nothing written', async () => {
    const { db, accepted } = accept(world('scheduled'), [SIZE_4]);
    expect(await conflictOf(accepted)).toEqual({
      reason: 'team_rule_not_acceptable',
      message: 'This team has not fought yet: change its size in its dialog.',
      kind: 'size',
    });
    expectNothingWritten(db);
  });
});
