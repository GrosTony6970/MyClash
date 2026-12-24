/**
 * The follow after a Pool writer, for a team Tournament (slice 9, ruling 1375; Calls 15, 28): every
 * team out of the Tournament follows its status again, so a Pool bout written under a team already
 * out is forfeited. Lyon Blades went out (Withdrawn) at 09:45; Paris Fers and Nice Lames are in.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  scopedTo,
  selectsFor,
  writesTo,
  type RecordedWrite,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  bout,
  LYON,
  LYON_SINCE,
  NICE,
  NOW,
  PARIS,
  PARIS_BEFORE,
  T,
  teamDoor,
  USER,
} from './team-status.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

const TEAM_READ = 'id, name, tournament_id, out_status, out_since';
const LYON_PARIS = bout('m-lp', LYON, PARIS);
const LYON_NICE = bout('m-ln', LYON, NICE);
const PARIS_NICE = bout('m-pn', PARIS, NICE);
const team = (
  id: string,
  name: string,
  status: string | null = null,
  since: string | null = null,
) => ({ id, name, tournament_id: T, out_status: status, out_since: since }) as SupabaseRow;

/**
 * `matches` as the database holds it: the bouts, each update applied by id. A seeded table keeps a
 * row as it was; here a bout one team's forfeit completed is completed for the next read.
 */
function liveBouts(bouts: SupabaseRow[], writes: () => RecordedWrite[]) {
  return {
    get rows() {
      return bouts.map((row) =>
        writes()
          .filter((w) => w.table === 'matches' && w.op === 'update')
          .filter((w) => scopedTo(w, 'id') === row['id'])
          .reduce((now, w) => ({ ...now, ...(w.row as SupabaseRow) }), row),
      );
    },
  };
}

/** The team door's world, `teams` holding these rows, the bouts live. */
function world(teams: SupabaseRow[], bouts: SupabaseRow[]) {
  let writes: () => RecordedWrite[] = () => [];
  const door = teamDoor({
    teams: [],
    more: {
      teams: { rows: teams },
      matches: liveBouts(bouts, () => writes()),
      match_forfeits: {
        rows: [],
        returning: (row) => ({ ...row, id: `f-${String(row['match_id'])}` }),
      },
    },
  });
  writes = () => door.db.writes;
  return door;
}

/** Lyon's status record on a bout of Lyon against `winner`, as the follow writes it. */
const lyonsRecord = (matchId: string, winner: string) => ({
  match_id: matchId,
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: LYON,
  winner_registration_id: null,
  winner_team_id: winner,
  reason: 'voluntary',
  score_policy: 'fixed_loss',
  forfeiting_score: 0,
  opponent_score: 6,
  can_continue: false,
  auto_created: true,
  parent_forfeit_id: null,
  previous_match_state: PARIS_BEFORE,
  by_user_id: USER,
  staff_account_id: null,
});

const inserts = (db: ReturnType<typeof world>['db']) =>
  writesTo(db, 'match_forfeits')
    .filter((w) => w.op === 'insert')
    .map((w) => w.row);

describe('followOutTeams: Lyon out, its two Pool bouts written after it went out', () => {
  const lyonOut = () => [
    team(LYON, 'Lyon Blades', 'withdrawn', LYON_SINCE),
    team(PARIS, 'Paris Fers'),
    team(NICE, 'Nice Lames'),
  ];

  it('writes two automatic records, whole, and completes both bouts; Paris–Nice stays', async () => {
    const { db, service } = world(lyonOut(), [LYON_PARIS, LYON_NICE, PARIS_NICE]);

    await service.followOutTeams(T, { userId: USER });

    // `toStrictEqual`: a key the row should not carry, even `undefined`, reds.
    expect(inserts(db)).toStrictEqual([lyonsRecord('m-lp', PARIS), lyonsRecord('m-ln', NICE)]);
    const completed = writesTo(db, 'matches').filter(
      (w) => (w.row as SupabaseRow)['status'] === 'completed',
    );
    expect(completed.map((w) => scopedTo(w, 'id'))).toEqual(['m-lp', 'm-ln']);
  });

  it('hands the Pool on once', async () => {
    const { service, completion } = world(lyonOut(), [LYON_PARIS, LYON_NICE, PARIS_NICE]);

    await service.followOutTeams(T, { userId: USER });

    expect(completion.onMatchCompleted.mock.calls).toEqual([['m-lp']]);
    expect(completion.pistesMoveOn.mock.calls).toEqual([[['m-lp', 'm-ln']]]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
  });

  it('reads the out teams of the Tournament, paged by id, with their name and spell', async () => {
    const { db, service } = world(lyonOut(), [LYON_PARIS, LYON_NICE, PARIS_NICE]);

    await service.followOutTeams(T, { userId: USER });

    // The out read, its page and the empty one; then Lyon's status read again after its follow.
    expect(selectsFor(db.from, 'teams')).toEqual([TEAM_READ, TEAM_READ, TEAM_READ]);
    expect(filtersFor(db.from, 'teams', 'not')).toEqual([
      ['out_status', 'is', null],
      ['out_status', 'is', null],
    ]);
    expect(filtersFor(db.from, 'teams', 'eq')).toEqual([
      ['tournament_id', T],
      ['tournament_id', T],
      ['id', LYON],
      ['tournament_id', T],
    ]);
    expect(filtersFor(db.from, 'teams', 'order')).toEqual([
      ['id', { ascending: true }],
      ['id', { ascending: true }],
    ]);
    expect(filtersFor(db.from, 'teams', 'gt')).toEqual([['id', LYON]]);
    expect(filtersFor(db.from, 'teams', 'limit')).toEqual([[1000], [1000]]);
  });

  it('nobody out: the one read, and nothing else', async () => {
    const { db, service, completion } = world(
      [team(LYON, 'Lyon Blades'), team(PARIS, 'Paris Fers')],
      [LYON_PARIS],
    );

    await service.followOutTeams(T, { userId: USER });

    expect(queriedTables(db.from)).toEqual(['teams']);
    expect(db.writes).toEqual([]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('followOutTeams: two out teams on one bout (ruling 131)', () => {
  it('the team out first forfeits it: Paris, out at 09:00, before Lyon, out at 09:45', async () => {
    const { db, service } = world(
      [
        team(LYON, 'Lyon Blades', 'withdrawn', LYON_SINCE),
        team(PARIS, 'Paris Fers', 'withdrawn', '2026-12-10T09:00:00.000Z'),
      ],
      [LYON_PARIS],
    );

    await service.followOutTeams(T, { userId: USER });

    expect(inserts(db)).toEqual([
      expect.objectContaining({
        match_id: 'm-lp',
        forfeiting_team_id: PARIS,
        winner_team_id: LYON,
      }),
    ]);
  });
});

describe('followOutTeams: a team whose follow fails', () => {
  it('is logged and kept; the other still follows, the hand-off runs, then it throws naming it', async () => {
    const { db, service, completion } = world(
      [
        team(LYON, 'Lyon Blades', 'withdrawn', LYON_SINCE),
        team(NICE, 'Nice Lames', 'withdrawn', '2026-12-10T09:00:00.000Z'),
      ],
      [LYON_PARIS, bout('m-np', NICE, PARIS)],
    );
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    // Nice goes first (out first): its forfeit insert fails.
    const from = db.from.getMockImplementation()!;
    db.from.mockImplementation((table: string) => {
      const chain = from(table);
      if (table !== 'match_forfeits') return chain;
      const write = chain.insert;
      chain.insert = vi.fn((row: unknown) => {
        if ((row as SupabaseRow)['forfeiting_team_id'] === NICE) throw new Error('connection lost');
        return write(row as never);
      }) as never;
      return chain;
    });

    await expect(service.followOutTeams(T, { userId: USER })).rejects.toThrow(
      `The out teams of Tournament ${T} did not all follow: Nice Lames: connection lost`,
    );
    expect(inserts(db)).toEqual([
      expect.objectContaining({ match_id: 'm-lp', forfeiting_team_id: LYON }),
    ]);
    expect(completion.onMatchCompleted.mock.calls).toEqual([['m-lp']]);
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      'Team team-nice did not follow a Pool write',
    ]);
    logged.mockRestore();
  });

  it('and the hand-off fails too: it throws naming both, each logged', async () => {
    const { db, service, completion } = world(
      [
        team(LYON, 'Lyon Blades', 'withdrawn', LYON_SINCE),
        team(NICE, 'Nice Lames', 'withdrawn', '2026-12-10T09:00:00.000Z'),
      ],
      [LYON_PARIS, bout('m-np', NICE, PARIS)],
    );
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const from = db.from.getMockImplementation()!;
    db.from.mockImplementation((table: string) => {
      const chain = from(table);
      if (table !== 'match_forfeits') return chain;
      const write = chain.insert;
      chain.insert = vi.fn((row: unknown) => {
        if ((row as SupabaseRow)['forfeiting_team_id'] === NICE) throw new Error('connection lost');
        return write(row as never);
      }) as never;
      return chain;
    });
    completion.onMatchCompleted.mockRejectedValue(new Error('socket hang up'));

    await expect(service.followOutTeams(T, { userId: USER })).rejects.toThrow(
      `The out teams of Tournament ${T} did not all follow: Nice Lames: connection lost; the hand-off: socket hang up`,
    );
    expect(completion.onMatchCompleted.mock.calls).toEqual([['m-lp']]);
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      'Team team-nice did not follow a Pool write',
      'The Pools were not handed on after a Pool write',
    ]);
    logged.mockRestore();
  });
});
