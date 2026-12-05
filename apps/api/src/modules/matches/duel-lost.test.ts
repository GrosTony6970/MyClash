import { afterEach, describe, expect, it, vi } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { HALTED, NOW, RUNNING, at, refusalOf, wroteNothing } from './clock-late-press.fixtures';
import { MatchesController } from './matches.controller';
import { BOUT, hit } from './scoring.service.corrections.fixtures';
import {
  closedHits,
  duel,
  duelBout,
  duelRules,
  inDuel,
  withRoundLog,
  type Duel,
} from './scoring.service.duels.fixtures';
import { BLUE_LEADS, CLOSED, ROUND_1_CLOSED, STAFF, endRound, series } from './round-end.fixtures';

/**
 * "Duel lost" (slice 6, calls 11-13; rulings 1243, 1310): a field of "End round". Paris (red)
 * meets Lyon (blue) in a bracket bout of 4 duels that stops when decided. The official closes the
 * open duel now, whatever the clock and the board: the duel keeps its own hits, the other team
 * wins it (nobody when both lost), and its reason is `duel_lost`. A lost duel is closed by the
 * official: a recompute never reopens it, and a correction moves its score, never its winner.
 */

const STOP_AT_4 = duelRules({ bracket: { count: 4, fightAll: false } });

/** Duel 2 as "Duel lost" closed it: Ben (Paris) hurt at 3–3, the duel to Lyon. */
const LOST_2: Duel = {
  round: 2,
  redScore: 3,
  blueScore: 3,
  winnerColor: 'blue',
  endReason: 'duel_lost',
};

/** Duel 1 to Paris, then duel 2 at 3–3 (`blue`: Lyon's hits in duel 2). */
const sheetAt3All = (blue = 3) => [
  ...closedHits([duel(1, 'red')]),
  inDuel(2, hit(2, 'red', 3)),
  inDuel(2, hit(3, 'blue', blue)),
];

/** The bout's clock: running, 60 s of the duel's 90 gone. "End round" on time would wait. */
function thirtySecondsLeft(t: ReturnType<typeof duelBout>) {
  const clock = t.clock as typeof t.clock & { clockAction: ReturnType<typeof vi.fn> };
  clock.getClockState.mockResolvedValue({
    status: 'running',
    totalActiveMs: 60_000,
    levelResolutionSteps: 0,
  });
  clock.clockAction = vi.fn().mockResolvedValue({ status: 'halted' });
  return clock;
}

describe('"Duel lost" of the open duel', () => {
  it('Ben hurt at 3–3 in duel 2: the duel closes 3–3 for Lyon, with 30 s still on the clock', async () => {
    const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', [duel(1, 'red')], sheetAt3All()));
    const clock = thirtySecondsLeft(t);

    await expect(t.service.endRoundOnTime(BOUT, STAFF, null, 'red')).resolves.toEqual({
      redScore: 3,
      blueScore: 3,
    });

    expect(t.written()?.row).toMatchObject({
      rounds_json: [duel(1, 'red'), LOST_2],
      red_round_wins: 1,
      blue_round_wins: 1,
      awaiting_round_advance: true,
      red_score: 3,
      blue_score: 3,
      current_round: 2,
    });
    expect(t.written()?.row).not.toHaveProperty('status');
    // The time is not asked: the clock is read once, by the halt after the duel closed. On time,
    // the level 3–3 would ask it first and be refused (`time_not_finished`).
    expect(clock.getClockState).toHaveBeenCalledTimes(1);
    expect(clock.clockAction.mock.calls[0]?.slice(0, 2)).toEqual([BOUT, 'halt']);
  });

  it("writes the duel's line: which duel, lost by which team (its id: a colour swap moves no team)", async () => {
    const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', [duel(1, 'red')], sheetAt3All()));
    thirtySecondsLeft(t);

    await t.service.endRoundOnTime(BOUT, STAFF, null, 'red');

    expect(writesTo(t.log, 'match_events')[0]?.row).toMatchObject({
      match_id: BOUT,
      type: 'round_end',
      reason: 'duel 2 lost by team team-paris',
      staff_account_id: 'staff-1',
    });
  });

  it('nobody for either team in a Pool duel at 0–0: a drawn duel, no winner (ruling 1310)', async () => {
    const closed = [duel(1, 'red')];
    const t = withRoundLog(duelBout(duelRules({}), 'pool', closed, closedHits(closed)));
    thirtySecondsLeft(t);

    await expect(t.service.endRoundOnTime(BOUT, STAFF, null, 'both')).resolves.toEqual({
      redScore: 0,
      blueScore: 0,
    });

    expect(t.written()?.row).toMatchObject({
      rounds_json: [
        duel(1, 'red'),
        { round: 2, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'duel_lost' },
      ],
      red_round_wins: 1,
      blue_round_wins: 0,
      awaiting_round_advance: true,
    });
    expect(writesTo(t.log, 'match_events')[0]?.row).toMatchObject({
      reason: 'duel 2 lost by teams team-paris and team-lyon',
    });
  });

  it('nobody for either team in duel 2 of the bracket, no draw in its chain: a drawn duel (1310)', async () => {
    // Only the extra duel needs a winner: a regular bracket duel lost by both is drawn.
    const closed = [duel(1, 'red')];
    const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', closed, closedHits(closed)));
    thirtySecondsLeft(t);

    await t.service.endRoundOnTime(BOUT, STAFF, null, 'both');

    expect(t.written()?.row).toMatchObject({
      rounds_json: [
        duel(1, 'red'),
        { round: 2, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'duel_lost' },
      ],
      red_round_wins: 1,
      blue_round_wins: 0,
      awaiting_round_advance: true,
    });
  });

  it("Lyon 3–0 of 4 on a lost duel 3: the bout ends, Lyon's, its reason `duel_lost` (call 13)", async () => {
    // Paris leads duel 3 2–0 when its Fighter does not come back.
    const closed = [duel(1, 'blue'), duel(2, 'blue')];
    const sheet = [...closedHits(closed), inDuel(3, hit(3, 'red', 2))];
    const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', closed, sheet));

    await t.service.endRoundOnTime(BOUT, STAFF, null, 'red');

    expect(t.written()?.row).toMatchObject({
      status: 'completed',
      winner_team_id: 'team-lyon',
      end_reason: 'duel_lost',
      blue_round_wins: 3,
      red_score: 2,
      blue_score: 0,
    });
  });
});

describe('"Duel lost" refused', () => {
  it.each([
    ['a best-of 3 bout', { bracket: 3 }],
    ['a single fight', { bracket: 1 }],
  ])('on %s: 400 `duel_lost_not_duels`, nothing written', async (_, bestOf) => {
    const rules = {
      ...STOP_AT_4,
      ruleset_config: { matchFormat: { pointCap: 7, bestOf: { pool: 1, finals: 1, ...bestOf } } },
    };
    const t = withRoundLog(duelBout(rules, 'single_elim', [], [hit(1, 'red', 2)]));

    expect(await refusalOf(t.service.endRoundOnTime(BOUT, STAFF, null, 'blue'))).toEqual({
      status: 400,
      code: 'duel_lost_not_duels',
    });
    expect(t.written()).toBeUndefined();
    expect(writesTo(t.log, 'match_events')).toEqual([]);
  });

  it('on a bout nobody started, or that was reset: 409 `bout_not_started`', async () => {
    const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', [], [], { status: 'scheduled' }));

    expect(await refusalOf(t.service.endRoundOnTime(BOUT, STAFF, null, 'red'))).toEqual({
      status: 409,
      code: 'bout_not_started',
    });
    expect(t.written()).toBeUndefined();
  });

  describe('nobody for either team in the extra duel of a bracket, Paris and Lyon 2–2 of 4', () => {
    const level = [duel(1, 'red'), duel(2, 'blue'), duel(3, 'red'), duel(4, 'blue')];

    it('is refused when the chain holds no draw: 400 `duel_lost_both_extra`, the bout stays open', async () => {
      const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', level, closedHits(level)));

      expect(await refusalOf(t.service.endRoundOnTime(BOUT, STAFF, null, 'both'))).toEqual({
        status: 400,
        code: 'duel_lost_both_extra',
      });
      expect(t.written()).toBeUndefined();
      expect(writesTo(t.log, 'match_events')).toEqual([]);
    });

    it('is a drawn bout when the organiser put a `draw` in the bracket chain', async () => {
      const rules = duelRules({ bracket: { count: 4, fightAll: false } }, [{ kind: 'draw' }]);
      const t = withRoundLog(duelBout(rules, 'single_elim', level, closedHits(level)));

      await t.service.endRoundOnTime(BOUT, STAFF, null, 'both');

      expect(t.written()?.row).toMatchObject({
        rounds_json: [...level, { round: 5, redScore: 0, blueScore: 0, winnerColor: null }],
        status: 'completed',
        winner_team_id: null,
        end_reason: 'rounds_spent',
      });
    });

    it('a second "nobody" press, the extra duel already closed: 400 `bout_completed`', async () => {
      // Tablet A closed the extra duel for Paris; tablet B's "nobody" comes second, now.
      const closed = [...level, duel(5, 'red')];
      const done = { current_round: 5, status: 'completed', winner_team_id: 'team-paris' };
      const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', closed, closedHits(closed), done));

      expect(await refusalOf(t.service.endRoundOnTime(BOUT, STAFF, null, 'both'))).toEqual({
        status: 400,
        code: 'bout_completed',
      });
      expect(t.written()).toBeUndefined();
      expect(writesTo(t.log, 'match_events')).toEqual([]);
    });

    it("one team's loss is taken with no draw in the chain: the other team wins the bout", async () => {
      const t = withRoundLog(duelBout(STOP_AT_4, 'single_elim', level, closedHits(level)));

      await t.service.endRoundOnTime(BOUT, STAFF, null, 'red');

      expect(t.written()?.row).toMatchObject({ status: 'completed', winner_team_id: 'team-lyon' });
    });
  });

  it('while the bout awaits its advance: the second tablet meets `round_awaits_advance`', async () => {
    // Tablet A ended duel 1 for Paris; tablet B's "Duel lost" of duel 1 comes second, now.
    const closed = [duel(1, 'red')];
    const awaiting = { current_round: 1, awaiting_round_advance: true };
    const t = withRoundLog(
      duelBout(STOP_AT_4, 'single_elim', closed, closedHits(closed), awaiting),
    );

    expect(await refusalOf(t.service.endRoundOnTime(BOUT, STAFF, null, 'red'))).toEqual({
      status: 400,
      code: 'round_awaits_advance',
    });
    expect(t.written()).toBeUndefined();
  });
});

describe('a late "Duel lost"', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('of the open duel: closes it at the time of the press, for the other team', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    // Lyon (blue) leads duel 1 2–1, 40 s of 90 gone, when its Fighter is hurt. On time, the duel
    // would wait for the clock, and then go to Lyon.
    const { db, scoring } = series(BLUE_LEADS, RUNNING, { match_rules: STOP_AT_4 });

    await expect(
      scoring.endRoundOnTime(BOUT, STAFF, endRound('10:00:40'), 'blue'),
    ).resolves.toEqual({ redScore: 1, blueScore: 2 });

    expect(writesTo(db, 'matches')[0]?.row).toMatchObject({
      rounds_json: [{ ...CLOSED, winnerColor: 'red', endReason: 'duel_lost' }],
      red_round_wins: 1,
      awaiting_round_advance: true,
    });
    expect(writesTo(db, 'match_events')[0]?.row).toMatchObject({
      type: 'round_end',
      occurred_at: at('10:00:40'),
    });
  });

  // A characterisation test: the late press answers before any "Duel lost" rule runs
  // (`placeLateRoundEnd`), so it pins today's order; it does not guard the duels check.
  it('whose duel is closed: answered with the duel as it was closed, nothing written', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    // Duel 1 closed for Lyon 2–1 by an "End round" on time; the other tablet's loss comes late.
    const bout = { ...ROUND_1_CLOSED, match_rules: STOP_AT_4 };
    const { db, scoring } = series(BLUE_LEADS, HALTED, bout);

    await expect(
      scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:30'), 'blue'),
    ).resolves.toEqual({ redScore: 1, blueScore: 2 });
    wroteNothing(db);
  });
});

describe('the door, POST /matches/:id/rounds/end', () => {
  it('passes `lost` to the round end, and null when the body has none', async () => {
    const matches = { endRoundOnTime: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }) };
    const staff = { authorizeMatchScoring: vi.fn().mockResolvedValue(STAFF) };
    const none = null as never;
    const door = new MatchesController(
      matches as never,
      none,
      none,
      staff as never,
      none,
      none,
      none,
      none,
    );

    await door.endRound(BOUT, { lost: 'red' }, {} as never);
    await door.endRound(BOUT, {}, {} as never);

    expect(matches.endRoundOnTime.mock.calls).toEqual([
      [BOUT, STAFF, null, 'red'],
      [BOUT, STAFF, null, null],
    ]);
  });
});

describe('a recompute after a lost duel', () => {
  const after = { current_round: 2, awaiting_round_advance: true };

  it('does not reopen it, though its sheet ends nothing at 3–3', async () => {
    const closed = [duel(1, 'red'), LOST_2];
    const t = duelBout(STOP_AT_4, 'single_elim', closed, sheetAt3All(), after);

    await t.service.recomputeMatchScore(BOUT);

    const row = t.written()?.row;
    expect(row).toMatchObject({ awaiting_round_advance: true, blue_round_wins: 1 });
    expect(row).not.toHaveProperty('rounds_json');
  });

  it("moves its score with its sheet, never its winner: a void of a Lyon hit reads 3–2, Lyon's", async () => {
    const closed = [duel(1, 'red'), LOST_2];
    const t = duelBout(STOP_AT_4, 'single_elim', closed, sheetAt3All(2), after);

    await t.service.recomputeMatchScore(BOUT);

    expect(t.written()?.row).toMatchObject({
      rounds_json: [duel(1, 'red'), { ...LOST_2, blueScore: 2 }],
      awaiting_round_advance: true,
      red_round_wins: 1,
      blue_round_wins: 1,
    });
  });
});
