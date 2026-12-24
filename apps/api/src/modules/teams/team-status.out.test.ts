/**
 * Marc takes a team out of Team Longsword (slice 8, D3; rulings 1338, 1339, 1341, 1345; Calls 82,
 * 83, 84, 87): every Pool Match of it not fought yet is forfeited at once, under the penalty
 * ruleset's rule for the word's reason; what was fought, by play or by a hand forfeit, stays.
 */
import { InternalServerErrorException, Logger } from '@nestjs/common';
import { FFAMHE_FORFEIT_RULES, type ForfeitRulesInForce } from '@myclash/types/forfeit-rules';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import {
  answer,
  bout,
  LYON,
  LYON_PARIS,
  lyonRow,
  NOW,
  PARIS,
  rulesWith,
  T,
  TAKEN_OUT,
  TEAM_UNFOUGHT_SELECT,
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

const WITHDRAW = { outStatus: 'withdrawn', expected: null } as const;
const DISQUALIFY = { outStatus: 'disqualified', expected: null } as const;
/** FFAMHE's rules as the door reads them, black card settings included. */
const RULES_IN_FORCE: ForfeitRulesInForce = {
  ...FFAMHE_FORFEIT_RULES,
  firstBlackCard: 'match',
  secondBlackCard: 'tournament',
};

/** Lyon–Paris before its forfeit: the snapshot every status forfeit keeps. */
const PARIS_BEFORE = {
  status: 'scheduled',
  red_score: 0,
  blue_score: 0,
  winner_registration_id: null,
  winner_team_id: null,
  ended_at: null,
  end_reason: null,
};

describe('Lyon out, Withdrawn: its one unfought Pool Match is forfeited, the rest stays', () => {
  it('writes one automatic record, its row whole (Call 83)', async () => {
    const { db, press } = teamDoor({ teams: TAKEN_OUT() });
    await press(WITHDRAW);

    // `toStrictEqual`: a key the row should not carry, even `undefined`, reds.
    expect(writesTo(db, 'match_forfeits').filter((w) => w.op === 'insert')).toHaveLength(1);
    expect(writesTo(db, 'match_forfeits')[0]!.row).toStrictEqual({
      match_id: 'm-paris',
      tournament_id: T,
      forfeiting_registration_id: null,
      forfeiting_team_id: LYON,
      winner_registration_id: null,
      winner_team_id: PARIS,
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
  });

  it('completes Lyon–Paris 0-6 for Paris, and writes nothing on Lyon–Nice or Lyon–Metz', async () => {
    const { db, press } = teamDoor({ teams: TAKEN_OUT() });
    await press(WITHDRAW);

    const matchWrites = writesTo(db, 'matches');
    expect(matchWrites.map((w) => w.filters)).toEqual([
      [{ method: 'eq', args: ['id', 'm-paris'] }],
    ]);
    expect(matchWrites[0]!.row).toEqual({
      status: 'completed',
      ended_at: NOW,
      winner_registration_id: null,
      winner_team_id: PARIS,
      red_score: 0,
      blue_score: 6,
      end_reason: 'forfeit',
      updated_at: NOW,
    });
  });

  it('writes the status with a compare on the stored one, the server’s now its spell', async () => {
    const { db, press } = teamDoor({ teams: TAKEN_OUT() });
    await press(WITHDRAW);

    const [write, ...more] = writesTo(db, 'teams');
    expect(more).toEqual([]);
    expect(write!.op).toBe('update');
    expect(write!.row).toEqual({ out_status: 'withdrawn', out_since: NOW, updated_at: NOW });
    expect(write!.filters).toEqual([
      { method: 'eq', args: ['id', LYON] },
      { method: 'eq', args: ['tournament_id', T] },
      { method: 'is', args: ['out_status', null] },
    ]);
  });

  it('hands the Pool on once, answers what it did, and writes one audit line', async () => {
    const { db, completion, press } = teamDoor({ teams: TAKEN_OUT() });
    const answered = await press(WITHDRAW);

    expect(completion.onMatchCompleted.mock.calls).toEqual([['m-paris']]);
    // And every bout it forfeited, for the pistes they were on.
    expect(completion.pistesMoveOn.mock.calls).toEqual([[['m-paris']]]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
    expect(answered).toEqual({ outStatus: 'withdrawn', forfeited: 1, broughtBack: 0 });
    expect(writesTo(db, 'audit_log').map((w) => w.row)).toEqual([
      {
        actor_user_id: USER,
        action: 'tournament.team.out',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { team: 'Lyon Blades', from: null, to: 'withdrawn' },
      },
    ]);
  });

  it('reads, as a literal: the team, the guard, the rules, then the follow; no rpc', async () => {
    const { db, press } = teamDoor({ teams: TAKEN_OUT() });
    await press(WITHDRAW);

    expect(queriedTables(db.from)).toEqual([
      'teams', // the team of the URL's Tournament
      'tournaments', // the over-Event guard: the Event of the Tournament
      'events',
      'tournaments', // the penalty ruleset's pin
      'events',
      'penalty_rulesets', // the built-in's id
      'penalty_rulesets', // its rules
      'matches', // a Match of the team in play (ruling 1344)
      'teams', // the status write
      'audit_log', // right after it (Call 88)
      'phases', // the follow: the Pool phases
      'matches', // the unfought bouts
      'match_forfeits', // the put-back skip
      'match_forfeits', // the insert
      'matches', // the bout completed
      'matches', // its result, read fresh
      'match_forfeits', // the result kept on the record
      'teams', // the status read again
    ]);
    expect(selectsFor(db.from, 'teams')).toEqual([
      'id, name, tournament_id, out_status, out_since',
      'id, out_status, out_since',
      'id, name, tournament_id, out_status, out_since',
    ]);
    expect(filtersFor(db.from, 'teams', 'eq').slice(0, 2)).toEqual([
      ['id', LYON],
      ['tournament_id', T],
    ]);
    expect(selectsFor(db.from, 'matches').slice(0, 2)).toEqual([
      'id, match_number_label, status, red_team_id, blue_team_id',
      TEAM_UNFOUGHT_SELECT,
    ]);
    // A team Tournament has no Swiss phase: `swiss_phase_over` is never asked.
    expect(filtersFor(db.from, 'phases', 'in')).toEqual([['type', ['pool']]]);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('the audit line of Take out (Call 88)', () => {
  const LINE = [
    {
      actor_user_id: USER,
      action: 'tournament.team.out',
      entity_type: 'tournament',
      entity_id: T,
      payload_json: { team: 'Lyon Blades', from: null, to: 'withdrawn' },
    },
  ];

  it('is written right after the status write: a follow that fails still leaves it', async () => {
    const { db, press } = teamDoor({
      teams: [
        answer(lyonRow()),
        answer({ id: LYON, out_status: 'withdrawn', out_since: NOW }),
        { data: null, error: { code: '08006', message: 'connection failure' } }, // the re-read
      ],
    });
    const quiet = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await expect(press(WITHDRAW)).rejects.toThrow('the read of teams');
    quiet.mockRestore();

    expect(writesTo(db, 'audit_log').map((w) => w.row)).toEqual(LINE);
  });

  it('a hand-off that fails still leaves it', async () => {
    const { db, completion, press } = teamDoor({ teams: TAKEN_OUT() });
    completion.onMatchCompleted.mockRejectedValueOnce(new Error('the bracket fill failed'));
    await expect(press(WITHDRAW)).rejects.toThrow('the bracket fill failed');

    expect(writesTo(db, 'audit_log').map((w) => w.row)).toEqual(LINE);
  });

  it('is best effort: an insert that fails is said, and the press is taken', async () => {
    const said = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { press } = teamDoor({ teams: TAKEN_OUT(), auditFails: true });
    expect(await press(WITHDRAW)).toEqual({ outStatus: 'withdrawn', forfeited: 1, broughtBack: 0 });
    expect(said).toHaveBeenCalledTimes(1);
    expect(String(said.mock.calls[0]![0])).toContain('was not written');
    said.mockRestore();
  });

  // Closing review 8-2 M4: the insert that THROWS (a lost socket), not one that answers an error.
  it('an insert that throws is said too, and the press, its status and its forfeits stand', async () => {
    const said = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, press } = teamDoor({ teams: TAKEN_OUT() });
    const ask = db.from.getMockImplementation()!;
    db.from.mockImplementation((table) => {
      const chain = ask(table);
      if (table === 'audit_log') {
        chain.insert.mockImplementation(() => {
          throw new Error('socket hang up');
        });
      }
      return chain;
    });

    expect(await press(WITHDRAW)).toEqual({ outStatus: 'withdrawn', forfeited: 1, broughtBack: 0 });
    expect(writesTo(db, 'teams').map((write) => write.row)).toEqual([
      { out_status: 'withdrawn', out_since: NOW, updated_at: NOW },
    ]);
    expect(writesTo(db, 'match_forfeits').filter((write) => write.op === 'insert')).toHaveLength(1);
    expect(said).toHaveBeenCalledTimes(1);
    expect(String(said.mock.calls[0]![0])).toContain('(the write threw)');
    said.mockRestore();
  });
});

describe('the reason and the outcome follow the word and the penalty ruleset', () => {
  it('Disqualified forfeits as a conduct violation; a keep-current rule keeps 0-0, Paris wins', async () => {
    const { db, press } = teamDoor({
      teams: TAKEN_OUT('disqualified'),
      rules: rulesWith('conduct_violation', { outcome: 'keep_current' }),
    });
    const answered = await press(DISQUALIFY);

    expect(writesTo(db, 'match_forfeits')[0]!.row).toMatchObject({
      reason: 'conduct_violation',
      score_policy: 'keep_current',
      winner_team_id: PARIS,
      forfeiting_score: 0,
      opponent_score: 0,
    });
    expect(writesTo(db, 'matches')[0]!.row).toMatchObject({
      winner_team_id: PARIS,
      red_score: 0,
      blue_score: 0,
      end_reason: 'forfeit',
    });
    expect(answered.outStatus).toBe('disqualified');
  });

  it('a draw rule (ruling 1345): no winner, 0-0', async () => {
    const { db, press } = teamDoor({
      teams: TAKEN_OUT(),
      rules: rulesWith('voluntary', { outcome: 'draw' }),
    });
    await press(WITHDRAW);

    expect(writesTo(db, 'match_forfeits')[0]!.row).toMatchObject({
      reason: 'voluntary',
      score_policy: 'draw',
      winner_registration_id: null,
      winner_team_id: null,
      forfeiting_score: 0,
      opponent_score: 0,
    });
    expect(writesTo(db, 'matches')[0]!.row).toMatchObject({
      winner_registration_id: null,
      winner_team_id: null,
      red_score: 0,
      blue_score: 0,
    });
  });
});

describe('the follow', () => {
  const SINCE = '2026-12-10T10:00:00.000Z';
  const lyonOut = {
    id: LYON,
    name: 'Lyon Blades',
    tournamentId: T,
    outStatus: 'withdrawn',
    outSince: SINCE,
  } as const;
  /** Lyon's own automatic record on Lyon–Paris, voided by hand at `at`. */
  const voidedByHand = (at: string) => ({
    id: 'f-auto',
    match_id: 'm-paris',
    tournament_id: T,
    forfeiting_registration_id: null,
    forfeiting_team_id: LYON,
    auto_created: true,
    voided_at: at,
    voided_by_return: false,
    replaced_at: null,
  });
  const follow = (setup: Parameters<typeof teamDoor>[0]) => {
    const door = teamDoor(setup);
    return {
      ...door,
      followed: door.service.follow(lyonOut, RULES_IN_FORCE, { userId: USER }),
    };
  };

  it('leaves a Match put back by hand in this spell; forfeits one put back before it', async () => {
    const teams = [answer(lyonRow('withdrawn', SINCE))];
    const during = follow({ teams, forfeits: [voidedByHand('2026-12-10T10:30:00.000Z')] });
    expect((await during.followed).forfeited).toBe(0);
    expect(writesTo(during.db, 'match_forfeits')).toEqual([]);
    expect(selectsFor(during.db.from, 'match_forfeits')).toEqual(['match_id']);
    expect(filtersFor(during.db.from, 'match_forfeits', 'eq')).toEqual([
      ['tournament_id', T],
      ['forfeiting_team_id', LYON],
      ['auto_created', true],
      ['voided_by_return', false],
    ]);
    expect(filtersFor(during.db.from, 'match_forfeits', 'gte')).toEqual([['voided_at', SINCE]]);

    const before = follow({ teams, forfeits: [voidedByHand('2026-12-10T09:00:00.000Z')] });
    expect((await before.followed).forfeited).toBe(1);
    expect(writesTo(before.db, 'match_forfeits')[0]!.row).toMatchObject({ match_id: 'm-paris' });
  });

  it('never forfeits a paused team Match (Race 5): it reads the scheduled ones only', async () => {
    const paused = bout('m-paused', LYON, PARIS, { status: 'paused' });
    const { db, followed } = follow({
      teams: [answer(lyonRow('withdrawn', SINCE))],
      bouts: [paused],
    });
    expect((await followed).forfeited).toBe(0);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['status', 'scheduled']]);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([['phase_id', ['p-pool']]]);
    expect(writesTo(db, 'match_forfeits')).toEqual([]);
    expect(writesTo(db, 'matches')).toEqual([]);
  });

  it('reads the status again after each pass; a status that moved runs one more', async () => {
    const { db, followed } = follow({
      teams: [answer(lyonRow()), answer(lyonRow())],
      bouts: [LYON_PARIS],
    });
    expect((await followed).forfeited).toBe(1);
    // Out, read in (moved), a pass in, read in again: where it was.
    expect(queriedTables(db.from).filter((table) => table === 'teams')).toHaveLength(2);
  });

  it('is a 5xx when the status keeps moving (RECONCILE_ROUNDS)', async () => {
    const { db, followed } = follow({
      teams: [answer(lyonRow()), answer(lyonRow('withdrawn', SINCE)), answer(lyonRow())],
      bouts: [LYON_PARIS],
    });
    await expect(followed).rejects.toBeInstanceOf(InternalServerErrorException);
    expect(queriedTables(db.from).filter((table) => table === 'teams')).toHaveLength(3);
  });
});
