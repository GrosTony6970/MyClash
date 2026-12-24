/**
 * The bout half of "out" (`out-bouts.ts`, Call 81), keyed by side: one owner for a Fighter and a
 * team. The Fighter's path is the base's, byte for byte: the row it inserts, the bouts it reads,
 * and the order of its reads. A team's record is held by the team alone, never by a Registration
 * that happens to carry the same id.
 */
import { FFAMHE_FORFEIT_RULES, type ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import type { BoutDeps } from './fighter-bouts';
import type { Fighter } from './fighter-cause';
import { takeOut } from './fighter-reconcile';
import { takeOutBouts, type OutSide } from './out-bouts';

const OUT_SINCE = '2026-12-10T10:00:00.000Z';
const RULES: ForfeitRulesInForce = {
  ...FFAMHE_FORFEIT_RULES,
  firstBlackCard: 'match',
  secondBlackCard: 'tournament',
};
const ACTOR = { userId: 'user-org' };
const PHASES = { rows: [{ id: 'p1', tournament_id: 't1', type: 'pool' }] };
const logger = { log: vi.fn(), warn: vi.fn() };

/** The Fighter's bouts read, as the base selected it (`fighter-reconcile.ts:98-100`). */
const FIGHTER_BOUTS_SELECT =
  'id, phase_id, swiss_round_id, red_registration_id, blue_registration_id, red_score, blue_score, status, winner_registration_id, ended_at, end_reason';
const LIVE_FORFEITS_SELECT =
  'id, match_id, reason, fighter_outcome, parent_forfeit_id, auto_created, under_out_status, winner_registration_id, winner_team_id, previous_match_state, resulting_match_state, replaced_at, created_at';
const SNAPSHOT_SELECT =
  'status, red_score, blue_score, winner_registration_id, winner_team_id, ended_at, end_reason';

/** Ana (`reg-ana`), withdrawn by hand, red on her one scheduled Pool bout against Bob. */
const ana: Fighter = {
  id: 'reg-ana',
  tournamentId: 't1',
  status: 'withdrawn',
  outSince: OUT_SINCE,
};
const anaVsBob: SupabaseRow = {
  id: 'm1',
  phase_id: 'p1',
  swiss_round_id: null,
  red_registration_id: 'reg-ana',
  blue_registration_id: 'reg-bob',
  red_score: 0,
  blue_score: 0,
  status: 'scheduled',
  winner_registration_id: null,
  ended_at: null,
  end_reason: null,
};

/** Lyon (`x`) against Paris (`y`), a scheduled team Pool bout. */
const lyonVsParis: SupabaseRow = {
  id: 'm1',
  phase_id: 'p1',
  swiss_round_id: null,
  red_registration_id: null,
  red_team_id: 'x',
  blue_registration_id: null,
  blue_team_id: 'y',
  red_score: 0,
  blue_score: 0,
  status: 'scheduled',
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};

const depsOver = (db: { service: unknown }): BoutDeps => ({
  db: db.service as BoutDeps['db'],
  logger,
});

describe('a Fighter out, through the side-keyed owner: the base, byte for byte', () => {
  const anasDb = (bouts: SupabaseRow[]) =>
    mockSupabase({
      phases: PHASES,
      matches: { rows: bouts },
      match_forfeits: { rows: [], returning: (row) => ({ ...row, id: 'f-new' }) },
    });

  it('inserts the base row: its 14 keys, no team column, of a FFAMHE voluntary forfeit', async () => {
    const db = anasDb([anaVsBob]);
    const taken = await takeOut(depsOver(db), ana, RULES, ACTOR);

    expect(taken).toEqual({
      forfeited: 1,
      ended: ['m1'],
      boutPerUnit: new Map([['p1', 'm1']]),
    });
    // `toStrictEqual`: a key set to `undefined` (a `winner_team_id` from `winnerColumns`) reds.
    expect(writesTo(db, 'match_forfeits')[0]!.row).toStrictEqual({
      match_id: 'm1',
      tournament_id: 't1',
      forfeiting_registration_id: 'reg-ana',
      winner_registration_id: 'reg-bob',
      reason: 'voluntary',
      score_policy: 'fixed_loss',
      forfeiting_score: 0,
      opponent_score: 6,
      can_continue: false,
      auto_created: true,
      parent_forfeit_id: null,
      previous_match_state: {
        status: 'scheduled',
        red_score: 0,
        blue_score: 0,
        winner_registration_id: null,
        winner_team_id: null,
        ended_at: null,
        end_reason: null,
      },
      by_user_id: 'user-org',
      staff_account_id: null,
    });
  });

  it('reads as the base did: the bouts, the skip, then the cause, each select whole', async () => {
    const db = anasDb([anaVsBob]);
    await takeOut(depsOver(db), ana, RULES, ACTOR);

    expect(queriedTables(db.from)).toEqual([
      'phases',
      'matches', // her unfought bouts
      'match_forfeits', // the put-back skip
      'match_forfeits', // the cause: her live forfeits
      'match_forfeits', // the insert
      'matches', // the bout completed
      'matches', // its result, read fresh
      'match_forfeits', // the result kept on the record
    ]);
    expect(selectsFor(db.from, 'phases')).toEqual(['id, type']);
    expect(filtersFor(db.from, 'phases', 'in')).toEqual([['type', ['pool', 'swiss']]]);
    expect(selectsFor(db.from, 'matches')).toEqual([FIGHTER_BOUTS_SELECT, SNAPSHOT_SELECT]);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([
      ['phase_id', ['p1']],
      ['status', ['scheduled', 'paused']],
    ]);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([
      ['red_registration_id.eq.reg-ana,blue_registration_id.eq.reg-ana'],
    ]);
    expect(selectsFor(db.from, 'match_forfeits')).toEqual(['match_id', LIVE_FORFEITS_SELECT, '*']);
    expect(filtersFor(db.from, 'match_forfeits', 'eq')).toEqual([
      // the put-back skip
      ['tournament_id', 't1'],
      ['forfeiting_registration_id', 'reg-ana'],
      ['auto_created', true],
      ['voided_by_return', false],
      // the cause: her live forfeits
      ['tournament_id', 't1'],
      ['forfeiting_registration_id', 'reg-ana'],
      // the result kept on the record
      ['id', 'f-new'],
    ]);
    expect(filtersFor(db.from, 'match_forfeits', 'gte')).toEqual([['voided_at', OUT_SINCE]]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('reads no cause when no bout is unfought: no live forfeits read, no insert', async () => {
    const db = mockSupabase({ phases: PHASES, matches: { rows: [] } });
    const taken = await takeOut(depsOver(db), ana, RULES, ACTOR);

    expect(taken).toEqual({ forfeited: 0, ended: [], boutPerUnit: new Map() });
    expect(queriedTables(db.from)).toEqual(['phases', 'matches']);
  });

  it('calls the cause once a bout is left, and never when none is', async () => {
    const cause = vi.fn(async () => ({ reason: 'voluntary' as const, parentForfeitId: null }));
    const side: OutSide = {
      kind: 'registration',
      id: 'reg-ana',
      tournamentId: 't1',
      outSince: OUT_SINCE,
    };

    await takeOutBouts(
      depsOver(mockSupabase({ phases: PHASES, matches: { rows: [] } })),
      side,
      cause,
      RULES,
      ACTOR,
    );
    expect(cause).not.toHaveBeenCalled();

    await takeOutBouts(depsOver(anasDb([anaVsBob])), side, cause, RULES, ACTOR);
    expect(cause).toHaveBeenCalledTimes(1);
  });
});

describe('a bout already held: only this side’s own automatic record is finished', () => {
  /** The insert meets a live record (23505); the held read answers `held`. */
  const heldDb = (bout: SupabaseRow, held: SupabaseRow) => {
    const forfeits: ChainResult[] = [
      { data: [], error: null }, // the put-back skip
      { data: null, error: { code: '23505', message: 'duplicate key' } }, // the insert
      { data: [held], error: null }, // the held read; repeats for the result kept on it
    ];
    return mockSupabase({ phases: PHASES, matches: { rows: [bout] }, match_forfeits: forfeits });
  };
  const record = (over: SupabaseRow): SupabaseRow => ({
    id: 'f-held',
    match_id: 'm1',
    tournament_id: 't1',
    forfeiting_registration_id: null,
    forfeiting_team_id: null,
    winner_registration_id: null,
    winner_team_id: null,
    reason: 'voluntary',
    forfeiting_score: 0,
    opponent_score: 6,
    auto_created: true,
    resulting_match_state: {},
    ...over,
  });
  const cause = async () => ({ reason: 'voluntary' as const, parentForfeitId: null });
  const lyon: OutSide = { kind: 'team', id: 'x', tournamentId: 't1', outSince: OUT_SINCE };
  const anaSide: OutSide = {
    kind: 'registration',
    id: 'reg-ana',
    tournamentId: 't1',
    outSince: OUT_SINCE,
  };

  const cases: [string, OutSide, SupabaseRow, SupabaseRow, number][] = [
    [
      'a team’s own record: held',
      lyon,
      lyonVsParis,
      record({ forfeiting_team_id: 'x', winner_team_id: 'y' }),
      1,
    ],
    [
      'a Registration’s record of the team’s id: not the team’s',
      lyon,
      lyonVsParis,
      record({ forfeiting_registration_id: 'x', winner_registration_id: 'y' }),
      0,
    ],
    [
      'a Fighter’s own record: held',
      anaSide,
      anaVsBob,
      record({ forfeiting_registration_id: 'reg-ana', winner_registration_id: 'reg-bob' }),
      1,
    ],
    [
      'a team’s record of the Fighter’s id: not the Fighter’s',
      anaSide,
      anaVsBob,
      record({ forfeiting_team_id: 'reg-ana', winner_team_id: 'reg-bob' }),
      0,
    ],
  ];

  it.each(cases)('%s', async (_name, side, bout, held, forfeited) => {
    const db = heldDb(bout, held);
    const taken = await takeOutBouts(depsOver(db), side, cause, RULES, ACTOR);

    expect(taken.forfeited).toBe(forfeited);
    expect(writesTo(db, 'matches').length).toBe(forfeited);
  });

  it('reads a team’s scheduled bouts alone, by its team columns, in its Pool phases', async () => {
    const db = heldDb(lyonVsParis, record({ forfeiting_team_id: 'x', winner_team_id: 'y' }));
    await takeOutBouts(depsOver(db), lyon, cause, RULES, ACTOR);

    expect(filtersFor(db.from, 'phases', 'in')).toEqual([['type', ['pool']]]);
    expect(selectsFor(db.from, 'matches')[0]).toBe(
      'id, phase_id, swiss_round_id, red_registration_id, red_team_id, blue_registration_id, blue_team_id, red_score, blue_score, status, winner_registration_id, winner_team_id, ended_at, end_reason',
    );
    expect(filtersFor(db.from, 'matches', 'eq')[0]).toEqual(['status', 'scheduled']);
    expect(filtersFor(db.from, 'matches', 'or')).toEqual([['red_team_id.eq.x,blue_team_id.eq.x']]);
    expect(filtersFor(db.from, 'match_forfeits', 'eq')).toEqual([
      // the put-back skip
      ['tournament_id', 't1'],
      ['forfeiting_team_id', 'x'],
      ['auto_created', true],
      ['voided_by_return', false],
      // the held read
      ['match_id', 'm1'],
      // the result kept on the record
      ['id', 'f-held'],
    ]);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});
