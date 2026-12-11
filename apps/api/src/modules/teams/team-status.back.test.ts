/**
 * Marc brings a team back into Team Longsword (slice 8, D4; rulings 1338, 1339, 1346; Calls 84,
 * 86, 87): exactly what its status forfeited comes back, its Pool Matches unfought again; a hand
 * forfeit stays, a bracket already filled stays, and a Match put back whose other team is out is
 * forfeited by that team.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import {
  answer,
  BACK,
  bout,
  BROUGHT_BACK,
  LYON,
  LYON_METZ,
  LYON_NICE,
  LYON_PARIS,
  LYON_PARIS_FORFEITED,
  LYON_SINCE,
  lyonRow,
  lyonsRecord,
  MARCS_FORFEIT,
  METZ,
  NICE,
  NO_OUT_OPPONENT,
  NOW,
  PARIS,
  PARIS_BEFORE,
  PARIS_FORFEITED,
  T,
  teamDoor,
  USER,
  VOIDED_BY_RETURN,
} from './team-status.fixtures';

// A bout put back to "not started" reads its Tournament's ruleset: that read has its own tests
// (`match-forfeits.service.restamp.test.ts`), so it answers a fixed one here.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve('t-longsword')),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-longsword' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

/** What the status record reads of itself (`team-out.ts`). */
const STATUS_RECORD_SELECT =
  'id, match_id, tournament_id, reason, forfeiting_registration_id, forfeiting_team_id, winner_registration_id, winner_team_id, forfeiting_score, opponent_score, resulting_match_state, replaced_at, previous_match_state';
const SNAPSHOT_SELECT =
  'status, red_score, blue_score, winner_registration_id, winner_team_id, ended_at, end_reason';

describe('Lyon back: only what its status forfeited comes back (Call 86)', () => {
  const lyonBack = () =>
    teamDoor({
      teams: BROUGHT_BACK(NO_OUT_OPPONENT),
      bouts: [LYON_PARIS_FORFEITED, LYON_NICE, LYON_METZ],
      forfeits: [lyonsRecord(), MARCS_FORFEIT],
    });

  it('puts Lyon–Paris back to its snapshot, the update whole; Lyon–Metz is not touched', async () => {
    const { db, press } = lyonBack();
    await press(BACK);

    expect(writesTo(db, 'matches').map((w) => [w.filters, w.row])).toEqual([
      [
        [{ method: 'eq', args: ['id', 'm-paris'] }],
        {
          status: 'scheduled',
          match_rules_id: 'rules-longsword',
          earlier_rules_ids: [],
          red_score: 0,
          blue_score: 0,
          winner_registration_id: null,
          winner_team_id: null,
          ended_at: null,
          end_reason: null,
          updated_at: NOW,
        },
      ],
    ]);
    // Lyon's record voided by its return; Marc's hand forfeit of Lyon–Metz has no write.
    expect(writesTo(db, 'match_forfeits').map((w) => [w.filters, w.row])).toEqual([
      [[{ method: 'eq', args: ['id', 'f-auto'] }], VOIDED_BY_RETURN],
    ]);
  });

  it('writes the status back in, with a compare on the stored word', async () => {
    const { db, press } = lyonBack();
    await press(BACK);

    expect(writesTo(db, 'teams').map((w) => [w.op, w.row, w.filters])).toEqual([
      [
        'update',
        { out_status: null, out_since: null, updated_at: NOW },
        [
          { method: 'eq', args: ['id', LYON] },
          { method: 'eq', args: ['tournament_id', T] },
          { method: 'eq', args: ['out_status', 'withdrawn'] },
        ],
      ],
    ]);
  });

  it('answers what it gave back, hands the bout on, and writes one audit line', async () => {
    const { db, completion, press } = lyonBack();
    const answered = await press(BACK);

    expect(answered).toEqual({ outStatus: null, forfeited: 0, broughtBack: 1 });
    expect(completion.onBoutPutBack.mock.calls).toEqual([['m-paris']]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
    expect(writesTo(db, 'audit_log').map((w) => w.row)).toEqual([
      {
        actor_user_id: USER,
        action: 'tournament.team.out',
        entity_type: 'tournament',
        entity_id: T,
        payload_json: { team: 'Lyon Blades', from: 'withdrawn', to: null },
      },
    ]);
  });

  it('reads the live automatic records of the team alone, its select whole', async () => {
    const { db, press } = lyonBack();
    await press(BACK);

    expect(selectsFor(db.from, 'match_forfeits')[0]).toBe(STATUS_RECORD_SELECT);
    // The read's three, then the void stamp's own.
    expect(filtersFor(db.from, 'match_forfeits', 'eq')).toEqual([
      ['tournament_id', T],
      ['forfeiting_team_id', LYON],
      ['auto_created', true],
      ['id', 'f-auto'],
    ]);
    expect(filtersFor(db.from, 'match_forfeits', 'is')).toEqual([['voided_at', null]]);
    // The out opponents of the bout put back: its two teams (the last `matches` read), then those
    // of them out.
    expect(selectsFor(db.from, 'matches')).toEqual([
      'id, status',
      SNAPSHOT_SELECT,
      'id, red_team_id, blue_team_id',
    ]);
    expect(filtersFor(db.from, 'matches', 'in')).toEqual([
      ['id', ['m-paris']],
      ['id', ['m-paris']],
    ]);
    expect(selectsFor(db.from, 'teams').at(-1)).toBe('id, tournament_id, out_status, out_since');
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([['id', [PARIS]]]);
    expect(filtersFor(db.from, 'teams', 'not')).toEqual([['out_status', 'is', null]]);
  });
});

describe('Lyon back from Disqualified', () => {
  it('compares on the stored word, gives the Match back and audits "from disqualified"', async () => {
    const { db, press } = teamDoor({
      teams: [
        answer(lyonRow('disqualified', LYON_SINCE)),
        answer({ id: LYON, out_status: null, out_since: null }),
        answer(lyonRow()),
        NO_OUT_OPPONENT,
      ],
      bouts: [LYON_PARIS_FORFEITED, LYON_NICE, LYON_METZ],
      forfeits: [lyonsRecord({ reason: 'conduct_violation' }), MARCS_FORFEIT],
    });
    const answered = await press({ outStatus: null, expected: 'disqualified' });

    expect(answered).toEqual({ outStatus: null, forfeited: 0, broughtBack: 1 });
    expect(writesTo(db, 'teams').map((w) => w.filters)).toEqual([
      [
        { method: 'eq', args: ['id', LYON] },
        { method: 'eq', args: ['tournament_id', T] },
        { method: 'eq', args: ['out_status', 'disqualified'] },
      ],
    ]);
    expect(writesTo(db, 'matches').map((w) => w.filters)).toEqual([
      [{ method: 'eq', args: ['id', 'm-paris'] }],
    ]);
    expect(
      writesTo(db, 'audit_log').map((w) => (w.row as { payload_json: unknown }).payload_json),
    ).toEqual([{ team: 'Lyon Blades', from: 'disqualified', to: null }]);
  });
});

describe('what the undo leaves alone', () => {
  it('a Match put back by hand during the spell: its record is voided, so not read', async () => {
    const { db, completion, press } = teamDoor({
      teams: BROUGHT_BACK(),
      bouts: [LYON_PARIS, LYON_NICE, LYON_METZ],
      forfeits: [lyonsRecord({ voided_at: '2026-12-10T09:50:00.000Z' }), MARCS_FORFEIT],
    });
    const answered = await press(BACK);

    expect(answered).toEqual({ outStatus: null, forfeited: 0, broughtBack: 0 });
    expect(writesTo(db, 'matches')).toEqual([]);
    expect(writesTo(db, 'match_forfeits')).toEqual([]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
  });

  it('a Match fought to another result since: the record voided, the Match left', async () => {
    const refought = bout('m-paris', LYON, PARIS, {
      status: 'completed',
      red_score: 5,
      blue_score: 3,
      winner_team_id: LYON,
      ended_at: '2026-12-10T09:55:00.000Z',
      end_reason: 'time_limit',
    });
    const { db, completion, press } = teamDoor({
      teams: BROUGHT_BACK(),
      bouts: [refought],
      forfeits: [lyonsRecord()],
    });
    const answered = await press(BACK);

    expect(writesTo(db, 'matches')).toEqual([]);
    expect(writesTo(db, 'match_forfeits').map((w) => w.row)).toEqual([VOIDED_BY_RETURN]);
    expect(answered).toEqual({ outStatus: null, forfeited: 0, broughtBack: 1 });
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
  });

  it('reads, as a literal, an undo that puts no Match back: no opponent read', async () => {
    // The ruleset reads of a bout put back and the re-stamp (its `stamp_match_rules` rpc) are
    // mocked out above: this literal holds the team code's own reads, not the press's every read.
    const refought = bout('m-paris', LYON, PARIS, {
      status: 'completed',
      end_reason: 'time_limit',
    });
    const { db, press } = teamDoor({
      teams: BROUGHT_BACK(),
      bouts: [refought],
      forfeits: [lyonsRecord()],
    });
    await press(BACK);

    expect(queriedTables(db.from)).toEqual([
      'teams', // the team of the URL's Tournament
      'tournaments', // the over-Event guard
      'events',
      'tournaments', // the penalty ruleset's pin
      'events',
      'penalty_rulesets',
      'penalty_rulesets',
      'tournaments', // the cap (ruling 1366): none here, so no count read
      'teams', // the status write (no Match-in-play read: 1344 names Withdraw only)
      'audit_log', // right after the write
      'match_forfeits', // the live status records
      'matches', // which of their Matches are in play
      'matches', // its result, read fresh
      'match_forfeits', // the record voided
      'teams', // the status read again
    ]);
    expect(selectsFor(db.from, 'matches')).toEqual(['id, status', SNAPSHOT_SELECT]);
    expect(selectsFor(db.from, 'match_forfeits')).toEqual([STATUS_RECORD_SELECT, '*']);
  });

  it('a Pool handed on: the Match comes back, the bracket stays as filled (Call 86, 1346)', async () => {
    // Every Match of the Pool completed: the Pool was handed on and the bracket filled, Lyon on
    // its first seed.
    const slot = (position: number, a: string, b: string) => ({
      id: `s-${position}`,
      phase_id: 'p-bracket',
      round: 1,
      position,
      registration_a_id: null,
      registration_b_id: null,
      team_a_id: a,
      team_b_id: b,
    });
    const { db, completion, press } = teamDoor({
      teams: BROUGHT_BACK(NO_OUT_OPPONENT),
      bouts: [LYON_PARIS_FORFEITED, LYON_NICE, LYON_METZ],
      forfeits: [lyonsRecord()],
      more: {
        phases: {
          rows: [
            { id: 'p-pool', tournament_id: T, type: 'pool', status: 'completed' },
            { id: 'p-bracket', tournament_id: T, type: 'single_elim', status: 'in_progress' },
          ],
        },
        bracket_slots: { rows: [slot(1, LYON, NICE), slot(2, METZ, PARIS)] },
      },
    });
    await press(BACK);

    expect(writesTo(db, 'matches').map((w) => w.filters)).toEqual([
      [{ method: 'eq', args: ['id', 'm-paris'] }],
    ]);
    // Nothing reads or writes the bracket; the completion owner hears of the bout put back only.
    expect(queriedTables(db.from)).not.toContain('bracket_slots');
    expect(writesTo(db, 'bracket_slots')).toEqual([]);
    expect(writesTo(db, 'phases')).toEqual([]);
    expect(completion.onBoutPutBack.mock.calls).toEqual([['m-paris']]);
    expect(completion.onMatchCompleted).not.toHaveBeenCalled();
  });
});

describe('two teams out: the Match Lyon gave back is forfeited by Paris', () => {
  const PARIS_SINCE = '2026-12-10T09:50:00.000Z';
  const parisRow = {
    id: PARIS,
    name: 'Paris Fers',
    tournament_id: T,
    out_status: 'withdrawn',
    out_since: PARIS_SINCE,
  };
  const turn = (data: unknown) => ({ data, error: null });

  it('Lyon back: its record voided, Lyon–Paris put back, then forfeited again by Paris', async () => {
    const { db, completion, press } = teamDoor({
      teams: BROUGHT_BACK(turn([parisRow]), answer(parisRow)),
      // `matches` answers in turn: Lyon–Paris changes during the press.
      matchesInTurn: [
        turn([{ id: 'm-paris', status: 'completed' }]), // in play?
        turn(PARIS_FORFEITED), // its result, read fresh
        turn(null), // put back
        turn([{ id: 'm-paris', red_team_id: LYON, blue_team_id: PARIS }]), // its two teams
        turn([LYON_PARIS]), // Paris's unfought Matches
        turn(null), // completed by Paris's forfeit
        turn({ ...PARIS_BEFORE, status: 'completed', red_score: 6, winner_team_id: LYON }),
      ],
      forfeits: [lyonsRecord()],
    });
    const answered = await press(BACK);

    expect(writesTo(db, 'match_forfeits').filter((w) => w.op === 'insert')).toHaveLength(1);
    expect(writesTo(db, 'match_forfeits').find((w) => w.op === 'insert')!.row).toMatchObject({
      match_id: 'm-paris',
      forfeiting_registration_id: null,
      forfeiting_team_id: PARIS,
      winner_registration_id: null,
      winner_team_id: LYON,
      reason: 'voluntary',
      auto_created: true,
    });
    expect(writesTo(db, 'matches').at(-1)!.row).toMatchObject({
      status: 'completed',
      winner_team_id: LYON,
      red_score: 6,
      blue_score: 0,
    });
    expect(answered).toEqual({ outStatus: null, forfeited: 1, broughtBack: 1 });
    expect(completion.onBoutPutBack.mock.calls).toEqual([['m-paris']]);
    expect(completion.onMatchCompleted.mock.calls).toEqual([['m-paris']]);
    // Paris's own skip, on its own spell.
    expect(filtersFor(db.from, 'match_forfeits', 'gte')).toEqual([['voided_at', PARIS_SINCE]]);
  });
});

describe('a new spell later', () => {
  it('a record voided by the return is no "put back by hand": out again, forfeited again', async () => {
    const NOON = '2026-12-10T12:00:00.000Z';
    vi.setSystemTime(new Date(NOON));
    const { db, press } = teamDoor({
      teams: [
        answer(lyonRow()),
        answer({ id: LYON, out_status: 'withdrawn', out_since: NOON }),
        answer(lyonRow('withdrawn', NOON)),
      ],
      bouts: [LYON_PARIS],
      forfeits: [lyonsRecord({ voided_at: '2026-12-10T11:00:00.000Z', voided_by_return: true })],
    });
    const answered = await press({ outStatus: 'withdrawn', expected: null });

    expect(answered.forfeited).toBe(1);
    expect(writesTo(db, 'match_forfeits')[0]!.row).toMatchObject({
      match_id: 'm-paris',
      forfeiting_team_id: LYON,
      auto_created: true,
    });
  });
});
