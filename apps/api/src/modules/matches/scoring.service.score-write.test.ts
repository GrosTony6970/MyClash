import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { scopedTo, supabaseChain, writesTo } from '../../common/testing/supabase-chain';
import {
  BOUT,
  hit,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Rulings 1153 and 1155: a write of the derived score that fails is reported, and never fails
 * the save that asked for it.
 *
 * Paul's hit is saved, then the write of the bout's new score fails. The pad's hit is in; failing
 * its request would make the pad send it again, or never send an undo the server holds. So the
 * recompute logs the fault in our words, reports it, and answers. It stops before every
 * after-effect: on the deciding hit, the clock's End would judge the old row and give the bout to
 * whoever led before the hit. The bout stays in play, and its next scoring action heals it.
 *
 * Ruling 1213: a black card's resend forfeits on what the recompute left, and is sent again on a
 * fault, so it asks for one (`throw`).
 */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

/** A bout in play, first to 7, Red 5 - Blue 4 on its row. */
const IN_PLAY = { status: 'running', winner_registration_id: null, end_reason: null };
const ROW_5_4 = storedBout({ ...IN_PLAY, red_score: 5, blue_score: 4 });
/** Red's 2 takes Red to the cap. */
const DECIDING = [
  hit(1, 'red', 3),
  hit(2, 'red', 2),
  hit(3, 'blue', 2),
  hit(4, 'blue', 2),
  hit(5, 'red', 2),
];

/** A best of 3, first to 7, its round 1 open. */
const bestOfThree = {
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: { matchFormat: { pointCap: 7, bestOf: { pool: 3, bracket: 3, finals: 3 } } },
  scoring_config_json: null,
};
const series = (over: Record<string, unknown> = {}) =>
  storedBout({
    ...IN_PLAY,
    phases: { type: 'single_elim' },
    match_rules: bestOfThree,
    match_number_label: 'QF1',
    red_score: 0,
    blue_score: 0,
    rounds_json: [],
    red_round_wins: 0,
    blue_round_wins: 0,
    awaiting_round_advance: false,
    ...over,
  });
/** Round 1, Red 7 - Blue 6: the cap closes it. */
const ROUND_1 = [
  hit(1, 'red', 3),
  hit(2, 'red', 3),
  hit(3, 'red', 1),
  hit(4, 'blue', 3),
  hit(5, 'blue', 3),
];
const WON_7_6 = {
  round: 1,
  redScore: 7,
  blueScore: 6,
  winnerColor: 'red',
  endReason: 'first_to_points',
};

/** The scorer over one bout whose clock runs, its next `times` score writes failing. */
function scoreOn(
  bout: Record<string, unknown>,
  sheet: Array<Record<string, unknown>>,
  times: number,
) {
  const t = setup(bout, sheet, RUNNING_EVENT);
  t.clock.getClockState.mockResolvedValue({ levelResolutionSteps: 0, status: 'running' });
  const clock = t.clock as typeof t.clock & { clockAction: ReturnType<typeof vi.fn> };
  clock.clockAction = vi.fn().mockResolvedValue({ status: 'ended' });
  const failed: unknown[] = [];
  const real = t.db.service.from;
  let left = times;
  t.db.service.from = vi.fn((table: string) => {
    const chain = real(table);
    if (table !== 'matches') return chain;
    const update = chain.update;
    chain.update = vi.fn((columns: unknown) => {
      if (left === 0) return update(columns);
      left -= 1;
      failed.push(columns);
      return supabaseChain({ data: null, error: FETCH_FAILED });
    }) as never;
    return chain;
  }) as never;
  return { ...t, clock, failed };
}

/** The lines of the database helper's own logger. */
function databaseLines(): string[] {
  const logged = vi.mocked(Logger.prototype.error);
  return logged.mock.calls
    .filter((_, i) => (logged.mock.contexts[i] as { context?: string }).context === 'Database')
    .map(([line]) => String(line));
}

function expectReportedOnce(): void {
  expect(databaseLines()).toEqual(['the write of the Match score failed: no code']);
  expect(captureApiException).toHaveBeenCalledOnce();
  expect(vi.mocked(captureApiException).mock.calls[0]).toEqual([
    new OwnWordsError('the write of the Match score: no code'),
    { door: 'scoring/score-write' },
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});
afterEach(() => vi.restoreAllMocks());

describe('a score write that fails is reported, and the recompute answers (ruling 1155)', () => {
  it('a single fight answers the score it computed, not the one its row holds', async () => {
    // Red 3 + 2, Blue 2 + 2: the sheet reads 5 - 4, the row 0 - 0.
    const sheet = DECIDING.slice(0, 4);
    const t = scoreOn(storedBout({ ...IN_PLAY, red_score: 0, blue_score: 0 }), sheet, 1);

    await expect(t.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 5,
      blueScore: 4,
    });

    expect(t.failed).toEqual([expect.objectContaining({ red_score: 5, blue_score: 4 })]);
    expectReportedOnce();
  });

  it('the deciding hit with a failed write leaves the bout in play: no End, no bracket, no League', async () => {
    const t = scoreOn(ROW_5_4, DECIDING, 1);

    await expect(t.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 7,
      blueScore: 4,
    });

    expect(t.failed).toEqual([
      expect.objectContaining({ status: 'completed', end_reason: 'first_to_points' }),
    ]);
    expect(t.clock.getClockState).not.toHaveBeenCalled();
    expect(t.clock.clockAction).not.toHaveBeenCalled();
    expect(t.matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
    expect(t.leagueRescore.afterResultWrite).not.toHaveBeenCalled();
    expectReportedOnce();
  });

  it("the bout's next scoring action heals it: Red wins at the cap, and the clock ends once", async () => {
    const t = scoreOn(ROW_5_4, DECIDING, 1);
    await t.service.recomputeMatchScore(BOUT);

    await t.service.recomputeMatchScore(BOUT);

    const [healed] = writesTo(t.db, 'matches');
    expect(healed?.row).toMatchObject({
      red_score: 7,
      blue_score: 4,
      status: 'completed',
      winner_registration_id: 'red',
      end_reason: 'first_to_points',
    });
    expect(scopedTo(healed, 'id')).toBe(BOUT);
    expect(t.clock.clockAction).toHaveBeenCalledOnce();
    expect(t.clock.clockAction.mock.calls[0]?.[1]).toBe('end');
    expect(t.matchCompletion.onMatchCompleted).toHaveBeenCalledWith(BOUT);
  });

  it('a series whose round the cap closes stops before its clock and its Leagues', async () => {
    const t = scoreOn(series(), ROUND_1, 1);

    await expect(t.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 7,
      blueScore: 6,
    });

    expect(t.failed).toEqual([
      expect.objectContaining({ rounds_json: [WON_7_6], awaiting_round_advance: true }),
    ]);
    expect(t.clock.getClockState).not.toHaveBeenCalled();
    expect(t.clock.clockAction).not.toHaveBeenCalled();
    expect(t.leagueRescore.afterResultWrite).not.toHaveBeenCalled();
    expectReportedOnce();

    // The next action closes the round again, and halts the clock between the two rounds.
    await t.service.recomputeMatchScore(BOUT);
    expect(writesTo(t.db, 'matches')[0]?.row).toMatchObject({ awaiting_round_advance: true });
    expect(t.clock.clockAction.mock.calls.map((call) => call[1])).toEqual(['halt']);
  });

  it('a round put back in play answers the score it computed, and reports the write', async () => {
    // Round 1 is closed 7 - 6 by the cap; a void of Red's 1 takes it back below the cap.
    const awaiting = series({
      rounds_json: [WON_7_6],
      red_round_wins: 1,
      awaiting_round_advance: true,
      red_score: 7,
      blue_score: 6,
    });
    const t = scoreOn(
      awaiting,
      ROUND_1.filter((row) => row.id !== 'e3'),
      1,
    );

    await expect(t.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 6,
      blueScore: 6,
    });

    expect(t.failed).toEqual([
      expect.objectContaining({ rounds_json: null, red_round_wins: 0, red_score: 6 }),
    ]);
    expectReportedOnce();
  });
});

describe('a recompute asked to throw is an error, never "scored" (ruling 1213)', () => {
  it.each([
    ['a single fight', ROW_5_4, DECIDING],
    ['a series', series(), ROUND_1],
    [
      'a round put back in play',
      series({ rounds_json: [WON_7_6], red_round_wins: 1, awaiting_round_advance: true }),
      ROUND_1.filter((row) => row.id !== 'e3'),
    ],
  ])('a failed write on %s', async (_, bout, sheet) => {
    const t = scoreOn(bout, sheet, 1);

    await expect(t.service.recomputeMatchScore(BOUT, undefined, 'throw')).rejects.toEqual(
      new OwnWordsError('the write of the Match score: no code'),
    );

    expect(t.failed).toHaveLength(1);
    expect(captureApiException).not.toHaveBeenCalled();
    expect(t.clock.clockAction).not.toHaveBeenCalled();
  });

  it.each([
    ['throw', new OwnWordsError('the read of matches: no code')],
    ['report', null],
  ] as const)('a bout not read, asked to %s', async (failed, fault) => {
    const t = scoreOn(ROW_5_4, DECIDING, 0);
    t.db.service.from = vi.fn(() => supabaseChain({ data: null, error: FETCH_FAILED })) as never;

    const asked = t.service.recomputeMatchScore(BOUT, undefined, failed);

    if (fault) await expect(asked).rejects.toEqual(fault);
    else await expect(asked).resolves.toEqual({ redScore: 0, blueScore: 0 });
  });
});
