/**
 * "Generate Pools" through the one caller of the Pool writers (slice 9, rulings 1375, 1378; Calls
 * 15, 27, 28; Race 5). Marc takes Lyon out (or Anna withdraws) while the Pools are generated: after
 * the draw read Lyon in (R), before the bouts are inserted (I). The status door's follow found no
 * bout; the writer's follow after its last insert finds Lyon out and forfeits its new bouts.
 */
import { ConflictException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  supabaseChain,
  writesTo,
  type ChainResult,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { boutWritesWorld, NOW, RULES, SCHEDULED, T, USER } from './bout-writes.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));
const reported = vi.mocked(captureApiException);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  reported.mockClear();
  // The writer says what it generated: quiet here; the follow's own lines are asserted.
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Lyon's status record on a new bout, whole: the other team wins it 6-0. */
const lyonsRecord = (bout: SupabaseRow) => ({
  match_id: bout['id'],
  tournament_id: T,
  forfeiting_registration_id: null,
  forfeiting_team_id: 'lyon',
  winner_registration_id: null,
  winner_team_id: bout['red_team_id'] === 'lyon' ? bout['blue_team_id'] : bout['red_team_id'],
  reason: 'voluntary',
  score_policy: 'fixed_loss',
  forfeiting_score: 0,
  opponent_score: 6,
  can_continue: false,
  auto_created: true,
  parent_forfeit_id: null,
  previous_match_state: SCHEDULED,
  by_user_id: USER,
  staff_account_id: null,
});

/** `tournaments` answers `answer` once the writer has inserted its bouts: the scope read. */
function scopeReadAnswers(w: ReturnType<typeof boutWritesWorld>, answer: ChainResult) {
  const from = w.db.from.getMockImplementation()!;
  w.db.from.mockImplementation((table) =>
    table === 'tournaments' && w.bouts().length > 0 ? supabaseChain(answer) : from(table),
  );
}

describe('Generate Pools while Lyon is taken out (Race 5)', () => {
  it("forfeits each of Lyon's new bouts, each record whole", async () => {
    const w = boutWritesWorld('team', { lateOut: true });
    const answer = await w.generate();

    const lyons = w
      .bouts()
      .filter((b) => b['red_team_id'] === 'lyon' || b['blue_team_id'] === 'lyon');
    expect(lyons).toHaveLength(2);
    expect(writesTo(w.db, 'match_forfeits').map((x) => [x.op, x.row])).toStrictEqual(
      lyons.flatMap((bout) => [
        ['insert', lyonsRecord(bout)],
        ['update', expect.anything()], // the result kept on the record
      ]),
    );
    expect(w.bouts().map((b) => b['status'])).toEqual(
      w.bouts().map((b) => (lyons.some((l) => l['id'] === b['id']) ? 'completed' : 'scheduled')),
    );
    // The Pool is handed on once (ruling 109).
    expect(w.completion.onMatchCompleted.mock.calls).toEqual([[lyons[0]!['id']]]);
    expect(answer.outFollowFailed).toBe(false);
  });

  it('the Fighter twin: Anna withdraws while they run; her settle runs, with no hand change', async () => {
    const w = boutWritesWorld('individual', { lateOut: true });
    await w.generate();

    expect(w.settled()).toStrictEqual([
      { registrationId: 'anna', tournamentId: T, rules: RULES, actor: { userId: USER } },
    ]);
  });
});

describe('Generate Pools: what follows, and what does not', () => {
  it('a refused write follows nothing: the 409 unchanged, no scope read', async () => {
    const w = boutWritesWorld('team', { phaseExists: true });
    const follow = vi.spyOn(w.teams, 'followOutTeams');

    await expect(w.generate()).rejects.toThrow(
      new ConflictException(
        'A pool phase already exists for this tournament. Use ?force=true to regenerate.',
      ),
    );
    expect(queriedTables(w.db.from)).toEqual(['phases']);
    expect(follow).not.toHaveBeenCalled();
  });

  it('nobody out: the scope read and the one out read; the writer’s answer plus the flag', async () => {
    const w = boutWritesWorld('team');
    const answer = await w.generate();

    expect(w.afterWriter()).toEqual(['tournaments', 'teams']);
    expect(selectsFor(w.db.from, 'tournaments').at(-1)).toBe('entrant_kind');
    expect(filtersFor(w.db.from, 'tournaments', 'eq').at(-1)).toEqual(['id', T]);
    expect(answer).toEqual({
      phaseId: 'phase-new',
      poolCount: 1,
      pools: [{ id: 'pool-new', name: 'Pool 1', matchCount: 3 }],
      totalMatches: 3,
      costReport: null,
      outFollowFailed: false,
    });
  });

  it('nobody out, an individual Tournament: the scope read and the one out read', async () => {
    const w = boutWritesWorld('individual');
    const answer = await w.generate();

    expect(w.afterWriter()).toEqual(['tournaments', 'registrations']);
    expect(selectsFor(w.db.from, 'registrations').at(-1)).toBe('id, out_since');
    expect(w.settled()).toEqual([]);
    expect(answer.outFollowFailed).toBe(false);
  });

  it('a Tournament gone after the write: a warning, no follow, the flag false', async () => {
    const w = boutWritesWorld('team');
    const follow = vi.spyOn(w.teams, 'followOutTeams');
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    scopeReadAnswers(w, { data: null, error: null });

    expect((await w.generate()).outFollowFailed).toBe(false);
    expect(follow).not.toHaveBeenCalled();
    expect(warned.mock.calls.map(([line]) => line)).toEqual([
      `Generate Pools of Tournament ${T}: its bouts are gone, so no out entrant has any to follow`,
    ]);
  });
});

describe('Generate Pools: a follow that fails after the write landed (Call 27)', () => {
  it('answers the write with outFollowFailed: true, logged and reported once; the Pools stay', async () => {
    const w = boutWritesWorld('team', { lateOut: true });
    vi.spyOn(w.teams, 'followOutTeams').mockRejectedValue(new Error('connection lost'));
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const answer = await w.generate();

    expect(answer).toEqual(
      expect.objectContaining({ phaseId: 'phase-new', outFollowFailed: true }),
    );
    // Our words: a message from below is never logged (`logReason`).
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      `Generate Pools of Tournament ${T}: the out entrants did not all follow: Error`,
    ]);
    expect(reported.mock.calls).toEqual([
      [new Error('connection lost'), { door: 'bout-writes/out-follow' }],
    ]);
    expect(w.db.writes.filter((x) => x.op === 'delete')).toEqual([]);
    expect(w.bouts()).toHaveLength(3);
  });

  it('the scope read fails: the same answer, logged and reported', async () => {
    const w = boutWritesWorld('team');
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    scopeReadAnswers(w, { data: null, error: { code: '08006', message: 'connection failure' } });

    expect((await w.generate()).outFollowFailed).toBe(true);
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      'the read of tournaments failed: connection_failure (08006)', // databaseFailed's own line
      `Generate Pools of Tournament ${T}: the out entrants did not all follow: the read of tournaments: connection_failure (08006)`,
    ]);
    expect(reported).toHaveBeenCalledTimes(1);
    expect(reported.mock.calls[0]![1]).toEqual({ door: 'bout-writes/out-follow' });
  });
});
