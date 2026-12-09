/**
 * The members write judges the roster against its Tournament's team rules (slice 7a, T6): rulings
 * 1219-1223, Calls 6, 15, 17, 18, 33 and 36. The real `replaceMembers`, the real
 * `HemaRatingsService` over a seeded snapshot, and the roster write played on the seeded rows as
 * 0304 writes them, so the answer read after the save shows what the save stored.
 *
 * The story: Marc runs a team Tournament (longsword). Lyon, Paris and Nantes save their rosters.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { ReplaceTeamMembersDto } from './dto/teams.dto';
import { TeamsService } from './teams.service';
import {
  bodyOf,
  bout,
  EV,
  frozen,
  LYON,
  NANTES,
  P,
  PARIS,
  rejectionOf,
  rosterKeyOfBody,
  setup,
  snapshotOf,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };
const CLUB_SAME_3 = { kind: 'club_same', min: 3 };
const SIZE_3 = { kind: 'size', min: 3, max: 3 };
const RUNNING_SELECT = 'id, match_number_label, status, red_team_id, blue_team_id';
const TOURNAMENT_READ = 'event_id, weapon, team_rules, ruleset_config';
const FAILED: ChainResult = {
  data: null,
  error: { code: '57014', message: 'secret db text' } as never,
};

type Db = ReturnType<typeof setup>['db'];
/** The arguments of the one roster write. */
const argsOf = (db: Db) => db.rpc.mock.calls[0]?.[1];

async function conflictOf(promise: Promise<unknown>) {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

function save(world: World, team: string, body: ReplaceTeamMembersDto) {
  const { db, teams } = setup(world);
  return { db, saved: teams.replaceMembers(T, team, body, USER) };
}

/** Lyon of 3: Anna and Chloé kept with their frozen ratings, and Ben new on seat 3. */
const LYON_KEPT: World = {
  tournament: { team_rules: [CAP] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe'] }],
  ratings: [frozen(LYON, 'anna', 'longsword', 1490), frozen(LYON, 'chloe', 'longsword', 1500)],
  snapshot: snapshotOf({ anna: 1600, chloe: 1550, ben: 1500 }),
};
const WITH_BEN = bodyOf(3, ['anna', 'chloe', 'ben']);
const NOT_READ = [
  'persons',
  'team_member_ratings',
  'team_rule_exceptions',
  'hema_ratings_snapshots',
];

describe('a Tournament with no rule (Call 17)', () => {
  it('sends no rating and no acceptance, and reads no Person, rating or acceptance', async () => {
    const { db, saved } = save({ ...LYON_KEPT, tournament: {} }, LYON, WITH_BEN);
    expect(await saved).toMatchObject({ composition: null, ratingsNotRead: false });
    expect(argsOf(db)).toMatchObject({ p_ratings: [], p_accepts: [] });
    for (const table of NOT_READ) expect(queriedTables(db.from)).not.toContain(table);
    // One Tournament read: the answer judges on the check's (Call 43).
    expect(selectsFor(db.from, 'tournaments')).toEqual([TOURNAMENT_READ]);
  });

  it('stored rules that cannot be read: saved, nothing sent, nothing more read (Call 10)', async () => {
    const { db, saved } = save({ ...LYON_KEPT, tournament: { team_rules: {} } }, LYON, WITH_BEN);
    expect((await saved).composition).toMatchObject({ rulesUnreadable: true });
    expect(argsOf(db)).toMatchObject({ p_ratings: [], p_accepts: [] });
    for (const table of NOT_READ) expect(queriedTables(db.from)).not.toContain(table);
  });
});

describe('ruling 1223: a kept member keeps the rating taken when she was named', () => {
  it('rates Ben only; the cap sums 1490 + 1500 + 1500 = 4490 under 4500: saved', async () => {
    const { db, saved } = save(LYON_KEPT, LYON, WITH_BEN);
    const answer = await saved;
    expect(argsOf(db)).toEqual({
      p_team_id: LYON,
      p_size: 3,
      p_members: [
        { person_id: P.anna, position: 1, is_captain: false },
        { person_id: P.chloe, position: 2, is_captain: false },
        { person_id: P.ben, position: 3, is_captain: false },
      ],
      p_ratings: [{ person_id: P.ben, weapon: 'longsword', rating: 1500 }],
      p_accepts: [],
    });
    expect(answer.ratingsNotRead).toBe(false);
    expect(answer.composition?.findings).toMatchObject([
      { kind: 'team_rating_total', status: 'meets', numbers: { total: 4490, max: 4500, count: 3 } },
    ]);
  });

  it('reads each row by its whole select string and its filters', async () => {
    const { db, saved } = save(LYON_KEPT, LYON, WITH_BEN);
    await saved;
    // The check's reads first, then the answer's (`compositionsOf`, T4), on the check's Tournament.
    expect(selectsFor(db.from, 'tournaments')).toEqual([TOURNAMENT_READ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([['id', T]]);
    expect(selectsFor(db.from, 'persons')).toEqual([
      'id, club_id, hema_ratings_id, global_persons(hema_ratings_id)',
    ]);
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([['id', [P.anna, P.chloe, P.ben]]]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['event_id', EV]]);
    // One read each by the check, then the answer's paged read (a page of rows, then the empty
    // page that ends it): a second read by the check is red.
    expect(selectsFor(db.from, 'team_member_ratings')).toEqual([
      'person_id, weapon, rating',
      'id, team_id, person_id, weapon, rating',
      'id, team_id, person_id, weapon, rating',
    ]);
    expect(filtersFor(db.from, 'team_member_ratings', 'eq')).toEqual([['team_id', LYON]]);
    expect(selectsFor(db.from, 'team_rule_exceptions')).toEqual([
      'kind, status, roster_key, rule_key',
      'id, team_id, kind, status, roster_key, rule_key',
    ]);
    expect(filtersFor(db.from, 'team_rule_exceptions', 'eq')).toEqual([['team_id', LYON]]);
    // Whether a snapshot exists (Call 42), then the snapshot.
    expect(selectsFor(db.from, 'hema_ratings_snapshots')).toEqual([
      'id, synced_at, fighter_count',
      'fighters, synced_at',
    ]);
  });

  it('a roster that names a Person twice sends one rating row for her (0304 upserts once)', async () => {
    // Zod refuses this body; the check must not rely on it: two rows fail the whole call.
    const { db, saved } = save(LYON_KEPT, LYON, { ...WITH_BEN, reserves: [P.ben] });
    await saved;
    expect(argsOf(db)?.['p_ratings']).toEqual([
      { person_id: P.ben, weapon: 'longsword', rating: 1500 },
    ]);
  });
});

describe('ruling 1219: a rule that breaks refuses; an open floor does not', () => {
  const clubs: World = {
    tournament: { team_rules: [CLUB_SAME_3] },
    teams: [
      { id: PARIS, size: 3, seats: [] },
      { id: NANTES, size: 3, seats: [] },
    ],
  };
  const PARIS_BODY = bodyOf(3, ['paul', 'rose', 'victor']);
  const BROKEN = {
    kind: 'club_same',
    status: 'breaks',
    numbers: { best: 2, min: 3 },
    personIds: [],
    reason: null,
    acceptable: true,
    accepted: false,
  };

  it('Paris with Victor of Lille, no empty seat: 409 team_composition, nothing written', async () => {
    const { db, saved } = save(clubs, PARIS, PARIS_BODY);
    expect(await conflictOf(saved)).toEqual({
      reason: 'team_composition',
      message: 'This team breaks a team rule of its Tournament.',
      findings: [BROKEN],
    });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('Nantes with seat 3 empty: saved, not complete', async () => {
    const { db, saved } = save(clubs, NANTES, bodyOf(3, ['hugo', 'ines']));
    expect((await saved).composition?.verdict).toBe('incomplete');
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });

  it('C15: the same Paris save accepting club_same: saved, the acceptance rides with it', async () => {
    const { db, saved } = save(clubs, PARIS, { ...PARIS_BODY, accept: ['club_same'] });
    const answer = await saved;
    expect(argsOf(db)?.['p_accepts']).toEqual([
      {
        kind: 'club_same',
        status: 'breaks',
        roster_key: rosterKeyOfBody(PARIS_BODY),
        rule_key: 'club_same|min=3',
        accepted_by_user_id: USER,
      },
    ]);
    expect(answer.composition?.verdict).toBe('accepted');
  });

  it('accepted already, for this roster: the same save sends no second acceptance', async () => {
    const key = { roster_key: rosterKeyOfBody(PARIS_BODY), rule_key: 'club_same|min=3' };
    const held = { id: 'x', team_id: PARIS, kind: 'club_same', status: 'breaks', ...key };
    const { db, saved } = save({ ...clubs, exceptions: [held] }, PARIS, {
      ...PARIS_BODY,
      accept: ['club_same'],
    });
    expect((await saved).composition?.verdict).toBe('accepted');
    expect(argsOf(db)?.['p_accepts']).toEqual([]);
  });

  it('the acceptance carries the key of its own rule, wherever the list holds it', async () => {
    const rules = [{ kind: 'reserves', max: 1 }, CLUB_SAME_3];
    const second = { ...clubs, tournament: { team_rules: rules } };
    const { db, saved } = save(second, PARIS, { ...PARIS_BODY, accept: ['club_same'] });
    await saved;
    expect(argsOf(db)?.['p_accepts']).toMatchObject([
      { kind: 'club_same', rule_key: 'club_same|min=3' },
    ]);
  });

  it('accepting only a rule Paris meets changes nothing: 409', async () => {
    const rules = [CLUB_SAME_3, { kind: 'reserves', max: 1 }];
    const both = { ...clubs, tournament: { team_rules: rules } };
    const { db, saved } = save(both, PARIS, { ...PARIS_BODY, accept: ['reserves'] });
    expect((await conflictOf(saved))['reason']).toBe('team_composition');
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('a kind outside the closed list is a 400, through the API’s own pipe', async () => {
    const pipe = new ZodOrClassValidationPipe({ whitelist: true, forbidNonWhitelisted: true });
    const meta = { type: 'body', metatype: ReplaceTeamMembersDto } as const;
    const answerOf = (accept: string[]) =>
      Promise.resolve(pipe.transform({ ...PARIS_BODY, accept }, meta)).then(
        () => 'taken',
        (error: unknown) => problemOf(error).statusCode,
      );
    expect(await answerOf(['club_same'])).toBe('taken');
    expect(await answerOf(['women'])).toBe(400);
  });
});

describe("Call 36: Lyon's size, once a bout of Lyon has started", () => {
  const SEATS = ['anna', 'ben', 'chloe', 'dora'] as const;
  const world = (status: string): World => ({
    tournament: { team_rules: [SIZE_3] },
    teams: [{ id: LYON, size: 4, seats: [...SEATS], reserves: ['david'] }],
    matches: [bout(LYON, status)],
  });
  /** Size 4 kept, the Reserve David swapped for Eva. */
  const SWAP = bodyOf(4, [...SEATS], ['eva']);
  const sizeFinding = (acceptable: boolean) => ({
    kind: 'size',
    status: 'breaks',
    numbers: { size: 4, min: 3, max: 3 },
    personIds: [],
    reason: null,
    acceptable,
    accepted: false,
  });

  it('a fought bout: size 4 kept breaks 3 to 3, acceptable; 409, the lock read once', async () => {
    const { db, saved } = save(world('completed'), LYON, SWAP);
    expect((await conflictOf(saved))['findings']).toEqual([sizeFinding(true)]);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'matches')).toEqual([RUNNING_SELECT, 'id']);
  });

  it('the same body accepting size: saved, its acceptance stored, the chip accepted', async () => {
    const { db, saved } = save(world('completed'), LYON, { ...SWAP, accept: ['size'] });
    const answer = await saved;
    expect(argsOf(db)?.['p_accepts']).toEqual([
      {
        kind: 'size',
        status: 'breaks',
        roster_key: rosterKeyOfBody(SWAP),
        rule_key: 'size|min=3|max=3',
        accepted_by_user_id: USER,
      },
    ]);
    expect(answer.composition?.verdict).toBe('accepted');
  });

  it('before any bout (scheduled): not acceptable, and accepting it changes nothing', async () => {
    const first = save(world('scheduled'), LYON, SWAP);
    expect((await conflictOf(first.saved))['findings']).toEqual([sizeFinding(false)]);
    const again = save(world('scheduled'), LYON, { ...SWAP, accept: ['size'] });
    expect((await conflictOf(again.saved))['findings']).toEqual([sizeFinding(false)]);
    expect(again.db.rpc).not.toHaveBeenCalled();
  });

  it('no bout, a body of size 5: 409, and only the size check reads the lock', async () => {
    const { db, saved } = save(world('scheduled'), LYON, bodyOf(5, [...SEATS], ['eva']));
    const [found] = (await conflictOf(saved))['findings'] as { acceptable: boolean }[];
    expect(found).toMatchObject({ kind: 'size', numbers: { size: 5 }, acceptable: false });
    expect(selectsFor(db.from, 'matches')).toEqual(['id', RUNNING_SELECT]);
  });

  it('the order: a size change after a fought bout is team_size_locked, judged by nothing', async () => {
    const { db, saved } = save(world('completed'), LYON, bodyOf(3, ['anna', 'ben', 'chloe']));
    expect((await conflictOf(saved))['reason']).toBe('team_size_locked');
    expect(selectsFor(db.from, 'tournaments')).toEqual([]);
  });
});

describe('the ratings a save takes', () => {
  // No snapshot row yet (Call 42): `teams.members.no-snapshot.test.ts`.

  it('the weapon moved to rapier: Anna is rated again, and the judged cap is the stored one', async () => {
    // Anna's frozen row is of longsword; today her rapier rating is 1350. Chloé and Ben hold
    // rapier rows, so they are not rated again (their 1700 today is never taken).
    const rapier: World = {
      tournament: { weapon: 'rapier', team_rules: [{ ...CAP, max: 4400 }] },
      teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'] }],
      ratings: [
        frozen(LYON, 'anna', 'longsword', 1490),
        frozen(LYON, 'chloe', 'rapier', 1500),
        frozen(LYON, 'ben', 'rapier', 1500),
      ],
      snapshot: snapshotOf({ anna: 1350, chloe: 1700, ben: 1700 }, 'rapier'),
    };
    const { db, saved } = save(rapier, LYON, { ...WITH_BEN, accept: ['team_rating_total'] });
    const answer = await saved;
    expect(argsOf(db)?.['p_ratings']).toEqual([
      { person_id: P.anna, weapon: 'rapier', rating: 1350 },
    ]);
    // The check judged 1350 + 1500 + 1500 = 4350: met, so nothing to accept. The list, reading
    // the rows the write stored, judges the same.
    expect(argsOf(db)?.['p_accepts']).toEqual([]);
    expect(answer.composition?.findings).toMatchObject([
      { status: 'meets', numbers: { total: 4350, max: 4400, count: 3 } },
    ]);
  });

  it('Call 33: the snapshot cannot be read: saved, no row for Ben, and the answer says so', async () => {
    const said = warningsOf('TeamMembersCheck');
    const { db, saved } = save({ ...LYON_KEPT, snapshot: FAILED }, LYON, WITH_BEN);
    const answer = await saved;
    expect(argsOf(db)?.['p_ratings']).toEqual([]);
    expect(answer.ratingsNotRead).toBe(true);
    expect(answer.composition?.findings).toMatchObject([
      { status: 'missing', reason: 'rating_not_taken', personIds: [P.ben] },
    ]);
    expect(said()).toEqual([
      'ratings not taken at a team roster save, the snapshot could not be read: ' +
        'the read of hema_ratings_snapshots: query_canceled (57014)',
    ]);
  });

  it('Call 33 opens no door: a failed read and Victor of Lille still give the 409', async () => {
    const paris: World = {
      tournament: { team_rules: [CAP, CLUB_SAME_3] },
      teams: [{ id: PARIS, size: 3, seats: [] }],
      snapshot: FAILED,
    };
    const { db, saved } = save(paris, PARIS, bodyOf(3, ['paul', 'rose', 'victor']));
    const answer = await conflictOf(saved);
    expect(answer['reason']).toBe('team_composition');
    expect(answer['findings']).toMatchObject([{ kind: 'club_same', status: 'breaks' }]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('a throw that is no failed read (a bug) stays a 500, never "ratings not read"', async () => {
    const { db } = setup(LYON_KEPT);
    const bug = new TypeError('a bug in the resolver');
    const ratings = {
      getSyncHistory: vi.fn(async () => [{ id: 's', syncedAt: '', fighterCount: 1 }]),
      resolveWeightedRatings: vi.fn(async () => Promise.reject(bug)),
    };
    const teams = new TeamsService({ service: db.service } as never, ratings as never);
    const error = await rejectionOf(teams.replaceMembers(T, LYON, WITH_BEN, USER));
    expect(error).toBe(bug);
    expect(problemOf(error).statusCode).toBe(500);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('a rule that reads no rating and no Club reads no snapshot and no Person', async () => {
    const reserves = { ...LYON_KEPT, tournament: { team_rules: [{ kind: 'reserves', max: 1 }] } };
    const { db, saved } = save({ ...reserves, snapshot: FAILED }, LYON, WITH_BEN);
    expect((await saved).ratingsNotRead).toBe(false);
    expect(argsOf(db)?.['p_ratings']).toEqual([]);
    expect(queriedTables(db.from)).not.toContain('hema_ratings_snapshots');
    expect(queriedTables(db.from)).not.toContain('persons');
  });
});
