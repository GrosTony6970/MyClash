import { boutOutcomes } from '@myclash/rules';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import type { SheetEnds } from './clock.service';
import { BOUT, hit, phase, setup } from './scoring.service.corrections.fixtures';
import { teamBout } from './scoring.service.survivor.fixtures';
import { timeLimitResult } from './time-limit-result';

/**
 * A team bout fought as a series of duels (slice 6, rulings 1238-1241), on the server.
 *
 * Paris (red) meets Lyon (blue). The bout's copy of its rules holds the duels: in a Pool every
 * duel is fought, in the bracket the series stops when decided, and a level bracket series fights
 * one extra duel. No best-of is set, so before the plan each of these bouts was a single fight.
 */

type Phase = { count: number; fightAll: boolean };

/** The bout's copy of its rules: first to 7, 90 s a duel, the duels of each phase. */
const duelRules = (
  duels: { pool?: Phase; bracket?: Phase; finals?: Phase },
  bracketLevel: Array<{ kind: string }> = [{ kind: 'sudden_death' }],
  format: Record<string, unknown> = {},
) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: {
      pointCap: 7,
      timeLimitsSeconds: { pool: 90, bracket: 90, finals: 90 },
      levelAtTime: { pool: [{ kind: 'draw' }], bracket: bracketLevel, finals: bracketLevel },
      teamDuels: {
        pool: duels.pool ?? { count: 3, fightAll: true },
        bracket: duels.bracket ?? { count: 3, fightAll: false },
        finals: duels.finals ?? { count: 3, fightAll: false },
      },
      ...format,
    },
  },
  scoring_config_json: {},
});

type Duel = {
  round: number;
  redScore: number;
  blueScore: number;
  winnerColor: 'red' | 'blue' | null;
  endReason: string;
};

/** A duel closed on time, 1–0 to its winner (0–0 drawn), as `rounds_json` holds it. */
const duel = (round: number, winner: 'red' | 'blue' | null, endReason = 'time_limit'): Duel => ({
  round,
  redScore: winner === 'red' ? 1 : 0,
  blueScore: winner === 'blue' ? 1 : 0,
  winnerColor: winner,
  endReason,
});

/** A hit of duel `round`. */
const inDuel = (round: number, row: ReturnType<typeof hit>) => ({ ...row, round_number: round });

/** The sheet of the closed duels: one hit of 1 for each duel's winner. */
const closedHits = (closed: Duel[]) =>
  closed
    .filter((d) => d.winnerColor !== null)
    .map((d, i) => inDuel(d.round, hit(i + 1, d.winnerColor as 'red' | 'blue', 1)));

/** The sheet of the closed duels, then the open duel won 7–0 by `winner`. */
function sheetOf(closed: Duel[], winner: 'red' | 'blue') {
  const before = closedHits(closed);
  const open = [3, 3, 1].map((value, i) =>
    inDuel(closed.length + 1, hit(before.length + i + 1, winner, value)),
  );
  return [...before, ...open];
}

/** A team bout in its duel `closed.length + 1`, the duels before it and its sheet as given. */
function duelBout(
  rules: ReturnType<typeof duelRules>,
  type: 'pool' | 'single_elim',
  closed: Duel[],
  sheet: Array<Record<string, unknown>>,
  over: Record<string, unknown> = {},
) {
  return setup(
    teamBout({
      phases: phase(type),
      match_number_label: type === 'pool' ? 'L1-P1-M01' : 'SF1',
      match_rules: rules,
      current_round: closed.length + 1,
      rounds_json: closed,
      red_round_wins: closed.filter((d) => d.winnerColor === 'red').length,
      blue_round_wins: closed.filter((d) => d.winnerColor === 'blue').length,
      ...over,
    }),
    sheet,
  );
}

/** "End round" writes its line to the bout's log, a table `setup`'s double does not hold. */
function withRoundLog<T extends ReturnType<typeof duelBout>>(t: T): T {
  const log = mockSupabase({ match_events: { rows: [] } });
  const bout = t.db.service.from;
  t.db.service.from = vi.fn((table: string) =>
    table === 'match_events' ? log.from(table) : bout(table),
  ) as never;
  return t;
}

const STOP_AT_4 = duelRules({ bracket: { count: 4, fightAll: false } });
const ONE_DUEL = duelRules({ bracket: { count: 1, fightAll: false } });
const LEVEL_2_2 = [duel(1, 'red'), duel(2, 'blue'), duel(3, 'red'), duel(4, 'blue')];

describe('ScoringService.recomputeMatchScore on a series of duels', () => {
  it('fights duel 3 of a Pool at 2–0: the bout waits for it, not completed', async () => {
    const closed = [duel(1, 'red')];
    const { service, written } = duelBout(duelRules({}), 'pool', closed, sheetOf(closed, 'red'));

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({ awaiting_round_advance: true, red_round_wins: 2 });
    expect(written()?.row).not.toHaveProperty('status');
  });

  it('holds a bracket series of 4 duels level at 2–2 for the extra duel', async () => {
    const closed = LEVEL_2_2.slice(0, 3);
    const { service, written } = duelBout(
      STOP_AT_4,
      'single_elim',
      closed,
      sheetOf(closed, 'blue'),
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      awaiting_round_advance: true,
      red_round_wins: 2,
      blue_round_wins: 2,
    });
    expect(written()?.row).not.toHaveProperty('status');
  });

  it("completes on the extra duel won by blue: blue's team, the extra duel's own reason", async () => {
    const sheet = sheetOf(LEVEL_2_2, 'blue');
    const { service, written } = duelBout(STOP_AT_4, 'single_elim', LEVEL_2_2, sheet);

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      status: 'completed',
      awaiting_round_advance: false,
      winner_team_id: 'team-lyon',
      end_reason: 'first_to_points',
      blue_round_wins: 3,
    });
  });

  it("decided by a drawn duel 3 at the doubles limit: Lyon's win, its last won duel's reason", async () => {
    // A Pool set to stop when decided, 4 duels, 3 doubles wipe a duel. Lyon won duels 1 and 2;
    // duel 3 is wiped (`max_doubles`, a loss for both). 2–0 with one duel left is decided.
    const rules = duelRules({ pool: { count: 4, fightAll: false } }, undefined, {
      maxDoubleHits: 3,
    });
    const closed = [duel(1, 'blue'), duel(2, 'blue', 'first_to_points')];
    const double = (seq: number) =>
      inDuel(3, {
        ...hit(seq, 'red', 0),
        type: 'double',
        first_striker_color: null,
        first_strike_value: null,
      } as unknown as ReturnType<typeof hit>);
    const sheet = [...closedHits(closed), double(3), double(4), double(5)];
    const { service, written } = duelBout(rules, 'pool', closed, sheet);

    await service.recomputeMatchScore(BOUT);

    const row = written()?.row as Record<string, unknown>;
    expect(row).toMatchObject({
      status: 'completed',
      winner_team_id: 'team-lyon',
      end_reason: 'first_to_points',
      blue_round_wins: 2,
    });
    // Read as every board reads a result: Lyon won, never a loss for both.
    const outcomes = boutOutcomes({
      winnerSideId: row['winner_team_id'] as string,
      redSideId: 'team-paris',
      blueSideId: 'team-lyon',
      endReason: row['end_reason'] as string,
    });
    expect(outcomes).toEqual({ red: 'loss', blue: 'win' });
  });
});

/**
 * A bout of ONE duel: a series all the same (`runsRounds`), where a best-of of 1 is a single fight.
 * Each door that asks "does this bout run rounds?" answers as a series here.
 */
describe('a bracket bout of one duel, at each door that asks whether it runs rounds', () => {
  it('recompute: Paris takes duel 1 at the cap, and the series records it', async () => {
    const { service, written } = duelBout(ONE_DUEL, 'single_elim', [], sheetOf([], 'red'));

    await service.recomputeMatchScore(BOUT);

    const row = written()?.row as Record<string, unknown>;
    expect(row).toMatchObject({ status: 'completed', winner_team_id: 'team-paris' });
    // A single fight writes neither: the series records its one duel.
    expect(row).toMatchObject({ red_round_wins: 1 });
    expect(row['rounds_json']).toHaveLength(1);
  });

  it('a correction: refused when it takes the closed duel from its winner', async () => {
    // Paris won duel 1 7–6 at the cap; the Event is over. Without Paris's first 3 it reads 4–6.
    const sheet = [
      hit(1, 'red', 3),
      hit(2, 'red', 3),
      hit(3, 'red', 1),
      hit(4, 'blue', 3),
      hit(5, 'blue', 3),
    ];
    const won = { ...duel(1, 'red', 'first_to_points'), redScore: 7, blueScore: 6 };
    const over = { status: 'completed', winner_team_id: 'team-paris', current_round: 1 };
    const { service } = duelBout(ONE_DUEL, 'single_elim', [won], sheet, over);

    await expect(service.assertCorrectionLands(BOUT, { dropExchangeIds: ['e1'] })).rejects.toEqual(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'correction_changes_closed_round' }),
      }),
    );
  });

  it("the clock End: leaves a series' score to its rounds, and writes nothing", async () => {
    // The row reads 0–0 and the sheet Paris 3: a single fight would take the sheet's score.
    const t = duelBout(ONE_DUEL, 'single_elim', [], [hit(1, 'red', 3)]);
    const clock = t.clock as typeof t.clock & { clockAction: ReturnType<typeof vi.fn> };
    clock.clockAction = vi.fn().mockResolvedValue({ status: 'ended' });
    await t.service.clockAction(BOUT, 'end');
    const sheetEnds = clock.clockAction.mock.calls[0]?.[6] as SheetEnds;

    await expect(sheetEnds(BOUT)).resolves.toBe('unchanged');
    expect(t.written()).toBeUndefined();
  });

  it('"End round": taken, a series, not "Not a best-of match"', async () => {
    // Lyon leads duel 1 2–1 when the official ends it on time.
    const sheet = [hit(1, 'blue', 2), hit(2, 'red', 1)];
    const { service, written } = withRoundLog(duelBout(ONE_DUEL, 'single_elim', [], sheet));

    await expect(service.endRoundOnTime(BOUT, { staffAccountId: 'staff-1' })).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });
    expect(written()?.row).toMatchObject({
      status: 'completed',
      winner_team_id: 'team-lyon',
      end_reason: 'time_limit',
    });
  });
});

describe('"End round" on a series of duels', () => {
  it('draws a series whose extra duel is drawn: rounds spent, no winner', async () => {
    // A bracket whose chain holds a draw, so the extra duel may end level (T6's "both lost").
    // The referee halted the clock at time, 90 s, and ends the duel level at 2–2.
    const rules = duelRules({ bracket: { count: 4, fightAll: false } }, [{ kind: 'draw' }]);
    const level = [inDuel(5, hit(1, 'blue', 2)), inDuel(5, hit(2, 'red', 2))];
    const t = withRoundLog(duelBout(rules, 'single_elim', LEVEL_2_2, level));
    const clock = t.clock as typeof t.clock & { clockAction: ReturnType<typeof vi.fn> };
    clock.getClockState.mockResolvedValue({
      status: 'halted',
      totalActiveMs: 90_000,
      levelResolutionSteps: 0,
    });
    clock.clockAction = vi.fn().mockResolvedValue({ status: 'ended' });

    await t.service.endRoundOnTime(BOUT, { staffAccountId: 'staff-1' });

    expect(t.written()?.row).toMatchObject({
      status: 'completed',
      winner_team_id: null,
      end_reason: 'rounds_spent',
    });
    // The series is over, so its clock ends with it.
    expect(clock.clockAction.mock.calls[0]?.slice(0, 2)).toEqual([BOUT, 'end']);
  });
});

describe('the clock End on a series of duels', () => {
  it('refuses a bout of one duel: its series is not decided by the clock', () => {
    const bout = {
      status: 'running',
      red_score: 3,
      blue_score: 1,
      match_number_label: 'SF1',
      phases: { type: 'single_elim' },
      match_rules: ONE_DUEL,
    };

    expect(timeLimitResult(bout, 0, 0)).toEqual({ refuse: { reason: 'series_not_decided' } });
  });
});
