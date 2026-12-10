/**
 * "Refresh ratings" (slice 7a, T8): Calls 7, 30, 34 and 37, ruling 1223. The real
 * `TeamCompositionService`, the real `HemaRatingsService` over a seeded snapshot, and
 * `refresh_team_member_ratings` played on the seeded rows as 0304 writes it, so the Teams list read
 * after the refresh shows what it stored. The write itself (a member who left gets no row, the
 * archive stays valid) is proven in SQL by `scripts/lib/team-ratings-refresh-probe.mjs` (T2).
 *
 * The story: Marc runs a team Tournament (longsword) with a cap of 4500 on the 3 best. Lyon and
 * Nantes are named; nothing is drawn yet.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { problemOf } from '../../common/api-exception.filter';
import { OwnWordsError } from '../../common/log-reason';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import {
  bodyOf,
  frozen,
  LYON,
  NANTES,
  P,
  rejectionOf,
  rosterKeyOfBody,
  setup,
  snapshotOf,
  T,
  type World,
} from './teams.members.composition.fixtures';

/** The list as an organiser reads it: every finding (C12). */
const ORGANISER = async () => true;
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };
const CAP_KEY = 'team_rating_total|max=4500|unratedAs=1000|count=3';
const ELSEWHERE = '66666666-6666-4666-8666-666666666666';
const FAILED: ChainResult = { data: null, error: { code: '57014', message: 'secret' } as never };

type Db = ReturnType<typeof setup>['db'];

function refresh(world: World) {
  const { db, teams, composition } = setup(world);
  return { db, teams, refreshed: composition.refreshRatings(T) };
}

/** The arguments of the one call of the function. */
const argsOf = (db: Db) => db.rpc.mock.calls[0]?.[1] as Record<string, unknown> | undefined;

async function conflictOf(promise: Promise<unknown>) {
  const error = await rejectionOf(promise);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

/** Refused before the snapshot: nothing read from it, nothing written. */
function expectNoSnapshotNoWrite(db: Db) {
  expect(queriedTables(db.from)).not.toContain('hema_ratings_snapshots');
  expect(db.rpc).not.toHaveBeenCalled();
}

const rating = (name: keyof typeof P, value: number, team = LYON) => ({
  team_id: team,
  person_id: P[name],
  weapon: 'longsword',
  rating: value,
});

/** Lyon of 3, rated when named: Anna 1490, Chloé 1550, Ben 1500. Today Anna is 1520. */
const LYON_NAMED: World = {
  tournament: { team_rules: [CAP] },
  teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'] }],
  ratings: [
    frozen(LYON, 'anna', 'longsword', 1490),
    frozen(LYON, 'chloe', 'longsword', 1550),
    frozen(LYON, 'ben', 'longsword', 1500),
  ],
  snapshot: snapshotOf({ anna: 1520, chloe: 1550, ben: 1500 }),
};

/** Lyon's acceptance of the cap, for its roster of now. */
const lyonAccepted = (status: string) => ({
  id: 'x-lyon',
  team_id: LYON,
  kind: 'team_rating_total',
  status,
  roster_key: rosterKeyOfBody(bodyOf(3, ['anna', 'chloe', 'ben'])),
  rule_key: CAP_KEY,
});

describe('before any draw: one call writes every named member', () => {
  it('sends the Tournament and one row per member, Anna 1490 → 1520', async () => {
    const { db, refreshed } = refresh(LYON_NAMED);
    expect(await refreshed).toEqual({ members: 3, acceptedMoved: [] });
    expect(db.rpc.mock.calls).toEqual([
      [
        'refresh_team_member_ratings',
        {
          p_tournament_id: T,
          p_ratings: [rating('anna', 1520), rating('chloe', 1550), rating('ben', 1500)],
        },
      ],
    ]);
    // The double ignores the payload: its keys are held to the function's own parameters.
    expect(Object.keys(argsOf(db) ?? {}).sort()).toEqual(
      lastFunctionParams('refresh_team_member_ratings').sort(),
    );
  });

  it('a member named twice on the roster read is one row (0304 writes each key once)', async () => {
    const twice = {
      ...LYON_NAMED,
      teams: [{ ...LYON_NAMED.teams[0]!, reserves: ['ben' as const] }],
    };
    const { db, refreshed } = refresh(twice);
    await refreshed;
    expect(argsOf(db)?.['p_ratings']).toEqual([
      rating('anna', 1520),
      rating('chloe', 1550),
      rating('ben', 1500),
    ]);
  });

  it('a member with no rating today is sent unrated', async () => {
    const { db, refreshed } = refresh({ ...LYON_NAMED, snapshot: snapshotOf({ anna: 1520 }) });
    await refreshed;
    expect(argsOf(db)?.['p_ratings']).toEqual([
      rating('anna', 1520),
      { ...rating('chloe', 0), rating: null },
      { ...rating('ben', 0), rating: null },
    ]);
  });

  it('reads the Tournament, then one row of the Pools and one of the bracket, by whole selects', async () => {
    // An individual's Pool row, another Tournament's team in a Pool and in the bracket, and an
    // empty slot of this one: none of them is a draw of this Tournament's teams.
    const notDrawn: World = {
      ...LYON_NAMED,
      pooled: [
        { id: 'pm-1', team_id: null, 'pools.phases.tournament_id': T },
        { id: 'pm-2', team_id: ELSEWHERE, 'pools.phases.tournament_id': ELSEWHERE },
      ],
      slotted: [
        { id: 's-1', team_a_id: null, team_b_id: null, 'phases.tournament_id': T },
        { id: 's-2', team_a_id: ELSEWHERE, team_b_id: null, 'phases.tournament_id': ELSEWHERE },
      ],
    };
    const { db, refreshed } = refresh(notDrawn);
    expect((await refreshed).members).toBe(3);
    expect(queriedTables(db.from).slice(0, 7)).toEqual([
      'tournaments',
      'pool_members',
      'bracket_slots',
      // The rosters before the snapshot: a member with no HEMA Ratings id needs none.
      'teams',
      'teams',
      'hema_ratings_snapshots',
      'hema_ratings_snapshots',
    ]);
    expect(selectsFor(db.from, 'tournaments')[0]).toBe('entrant_kind, weapon, team_rules');
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([['id', T]]);
    expect(selectsFor(db.from, 'pool_members')).toEqual([
      'team_id, pools!inner(phases!inner(tournament_id))',
    ]);
    expect(filtersFor(db.from, 'pool_members', 'eq')).toEqual([['pools.phases.tournament_id', T]]);
    expect(filtersFor(db.from, 'pool_members', 'not')).toEqual([['team_id', 'is', null]]);
    expect(filtersFor(db.from, 'pool_members', 'limit')).toEqual([[1]]);
    expect(selectsFor(db.from, 'bracket_slots')).toEqual(['id, phases!inner(tournament_id)']);
    expect(filtersFor(db.from, 'bracket_slots', 'eq')).toEqual([['phases.tournament_id', T]]);
    expect(filtersFor(db.from, 'bracket_slots', 'or')).toEqual([
      ['team_a_id.not.is.null,team_b_id.not.is.null'],
    ]);
    expect(filtersFor(db.from, 'bracket_slots', 'limit')).toEqual([[1]]);
    // Whether a snapshot exists (Call 42), then the snapshot.
    expect(selectsFor(db.from, 'hema_ratings_snapshots')).toEqual([
      'id, synced_at, fighter_count',
      'fighters, synced_at',
    ]);
  });
});

describe('Call 42: no HEMA Ratings snapshot on this stack yet', () => {
  it('409 hema_ratings_not_synced; no call: the ratings taken stay', async () => {
    // A restored Tournament before the 03:30 sync: unrated would be written over every rating.
    const { db, refreshed } = refresh({ ...LYON_NAMED, snapshot: { rows: [] } });
    expect(await conflictOf(refreshed)).toEqual({
      reason: 'hema_ratings_not_synced',
      message:
        'HEMA Ratings has not been read on this server yet: refresh the ratings after a sync.',
    });
    expect(selectsFor(db.from, 'hema_ratings_snapshots')).toEqual(['id, synced_at, fighter_count']);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('nobody named has a HEMA Ratings id: each is written unrated, no snapshot asked', async () => {
    const zoe = {
      tournament: { team_rules: [CAP] },
      teams: [{ id: LYON, size: 1, seats: ['zoe' as const] }],
    };
    const { db, refreshed } = refresh({ ...zoe, snapshot: { rows: [] } });
    expect(await refreshed).toEqual({ members: 1, acceptedMoved: [] });
    expect(argsOf(db)?.['p_ratings']).toEqual([
      { team_id: LYON, person_id: P.zoe, weapon: 'longsword', rating: null },
    ]);
    expect(queriedTables(db.from)).not.toContain('hema_ratings_snapshots');
  });
});

describe('Call 37: a save removed Ben between the roster read and the call', () => {
  it('the function wrote 2 of the 3 rows sent: the answer says 2, never 3', async () => {
    // The function skips Ben: he is on no live row of Lyon any more (the SQL probe proves it).
    const wrote2 = { refresh_team_member_ratings: () => ({ data: 2, error: null }) };
    const { db, refreshed } = refresh({ ...LYON_NAMED, rpc: wrote2 });
    expect((await refreshed).members).toBe(2);
    expect(argsOf(db)?.['p_ratings']).toHaveLength(3);
  });

  it('a failed call: the database failure, and no answer', async () => {
    quietFailedCalls();
    const lost = { refresh_team_member_ratings: () => LOST };
    const error = await rejectionOf(refresh({ ...LYON_NAMED, rpc: lost }).refreshed);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('the call of refresh_team_member_ratings'));
  });
});

describe('C5 and Call 34: what a refresh does to an acceptance', () => {
  /** Lyon accepted over the cap: 1600 + 1520 + 1500 = 4620. */
  const lyonOver = (today: World['snapshot']): World => ({
    tournament: { team_rules: [CAP] },
    teams: [{ id: LYON, size: 3, seats: ['anna', 'chloe', 'ben'] }],
    ratings: [
      frozen(LYON, 'anna', 'longsword', 1600),
      frozen(LYON, 'chloe', 'longsword', 1520),
      frozen(LYON, 'ben', 'longsword', 1500),
    ],
    exceptions: [lyonAccepted('breaks')],
    snapshot: today,
  });

  it('Lyon accepted over the cap, its total moves 4620 → 4650: named, and still accepted', async () => {
    const { teams, refreshed } = refresh(
      lyonOver(snapshotOf({ anna: 1600, chloe: 1550, ben: 1500 })),
    );
    expect(await refreshed).toEqual({ members: 3, acceptedMoved: ['Lyon'] });
    const [lyon] = await teams.list(T, ORGANISER);
    expect(lyon?.composition).toMatchObject({
      verdict: 'accepted',
      findings: [{ status: 'breaks', numbers: { total: 4650 }, accepted: true }],
    });
  });

  it('Lyon accepted on member_rating, Anna 5100 → 5400 over 5000: named, still accepted', async () => {
    // The finding holds only the bound and Anna's id: only her rating says it moved (Call 7).
    const RANGE = { kind: 'member_rating', max: 5000, unratedAs: 1000 };
    const lyon: World = {
      ...lyonOver(snapshotOf({ anna: 5400, chloe: 1520, ben: 1500 })),
      tournament: { team_rules: [RANGE] },
      ratings: [
        frozen(LYON, 'anna', 'longsword', 5100),
        frozen(LYON, 'chloe', 'longsword', 1520),
        frozen(LYON, 'ben', 'longsword', 1500),
      ],
      exceptions: [
        {
          ...lyonAccepted('breaks'),
          kind: 'member_rating',
          rule_key: 'member_rating|max=5000|unratedAs=1000',
        },
      ],
    };
    const { teams, refreshed } = refresh(lyon);
    expect(await refreshed).toEqual({ members: 3, acceptedMoved: ['Lyon'] });
    expect((await teams.list(T, ORGANISER))[0]?.composition).toMatchObject({
      verdict: 'accepted',
      findings: [{ status: 'breaks', numbers: { max: 5000 }, personIds: [P.anna], accepted: true }],
    });
  });

  it('Lyon accepted, its numbers the same today: not named', async () => {
    const { refreshed } = refresh(lyonOver(snapshotOf({ anna: 1600, chloe: 1520, ben: 1500 })));
    expect(await refreshed).toEqual({ members: 3, acceptedMoved: [] });
  });

  it('Nantes accepted as missing data; Farid now 1900 breaks the cap: not named, breaks', async () => {
    const nantes: World = {
      tournament: { team_rules: [CAP] },
      teams: [{ id: NANTES, size: 3, seats: ['hugo', 'ines', 'farid'] }],
      // Farid was named while HEMA Ratings could not be read: no rating taken (Call 33).
      ratings: [
        frozen(NANTES, 'hugo', 'longsword', 1400),
        frozen(NANTES, 'ines', 'longsword', 1400),
      ],
      exceptions: [
        {
          ...lyonAccepted('missing'),
          id: 'x-nantes',
          team_id: NANTES,
          roster_key: rosterKeyOfBody(bodyOf(3, ['hugo', 'ines', 'farid'])),
        },
      ],
      snapshot: snapshotOf({ hugo: 1400, ines: 1400, farid: 1900 }),
    };
    const { teams, composition } = setup(nantes);
    expect((await teams.list(T, ORGANISER))[0]?.composition?.verdict).toBe('accepted');
    expect(await composition.refreshRatings(T)).toEqual({ members: 3, acceptedMoved: [] });
    expect((await teams.list(T, ORGANISER))[0]?.composition).toMatchObject({
      verdict: 'breaks',
      findings: [{ status: 'breaks', numbers: { total: 4700 }, acceptable: true, accepted: false }],
    });
  });
});

describe('what is refused, before any snapshot read or write', () => {
  it('a Tournament deleted meanwhile: a worded 404, its code, no id', async () => {
    const { db, composition } = setup(LYON_NAMED);
    const error = await rejectionOf(composition.refreshRatings(ELSEWHERE));
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toEqual({
      code: 'tournament_not_found',
      message: 'This Tournament no longer exists.',
    });
    expect(JSON.stringify(problemOf(error))).not.toContain(ELSEWHERE);
    expectNoSnapshotNoWrite(db);
  });

  it('a Pool of the Tournament holds a team: 409 ratings_frozen_by_draw', async () => {
    const pooled = [{ id: 'pm-1', team_id: LYON, 'pools.phases.tournament_id': T }];
    const { db, refreshed } = refresh({ ...LYON_NAMED, pooled });
    expect(await conflictOf(refreshed)).toEqual({
      reason: 'ratings_frozen_by_draw',
      message: 'The Pools or the bracket are drawn: the ratings stay as they were.',
    });
    expectNoSnapshotNoWrite(db);
  });

  it('a bracket slot of the Tournament holds a team: the same 409', async () => {
    const slotted = [{ id: 's-1', team_a_id: null, team_b_id: LYON, 'phases.tournament_id': T }];
    const { db, refreshed } = refresh({ ...LYON_NAMED, slotted });
    expect((await conflictOf(refreshed))['reason']).toBe('ratings_frozen_by_draw');
    expectNoSnapshotNoWrite(db);
  });

  it('an individual Tournament: 409 entrant_kind_mismatch', async () => {
    const individual = { entrant_kind: 'individual', team_rules: [] };
    const { db, refreshed } = refresh({ ...LYON_NAMED, tournament: individual });
    expect((await conflictOf(refreshed))['reason']).toBe('entrant_kind_mismatch');
    expectNoSnapshotNoWrite(db);
  });

  it('a cap rule whose weapon was removed later: 409 team_rule_no_rating', async () => {
    const noWeapon = { ...LYON_NAMED, tournament: { team_rules: [CAP], weapon: '' } };
    const { db, refreshed } = refresh(noWeapon);
    expect(await conflictOf(refreshed)).toEqual({
      reason: 'team_rule_no_rating',
      message: 'This Tournament has no rating rule or no weapon: there is no rating to read.',
    });
    expectNoSnapshotNoWrite(db);
  });

  it('stored rules that cannot be read: 409 team_rules_unreadable, never "no rule" (Call 10)', async () => {
    const { db, refreshed } = refresh({ ...LYON_NAMED, tournament: { team_rules: {} } });
    expect((await conflictOf(refreshed))['reason']).toBe('team_rules_unreadable');
    expectNoSnapshotNoWrite(db);
  });

  it('no rating rule (a Club rule only): the same 409', async () => {
    const clubOnly = { ...LYON_NAMED, tournament: { team_rules: [{ kind: 'club_same', min: 2 }] } };
    const { db, refreshed } = refresh(clubOnly);
    expect((await conflictOf(refreshed))['reason']).toBe('team_rule_no_rating');
    expectNoSnapshotNoWrite(db);
  });
});

describe('the snapshot read is strict', () => {
  it('a snapshot that cannot be read: 500, nothing written', async () => {
    quietFailedCalls();
    const { db, refreshed } = refresh({ ...LYON_NAMED, snapshot: FAILED });
    const error = await rejectionOf(refreshed);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect(problemOf(error).statusCode).toBe(500);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
