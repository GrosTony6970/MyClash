import { describe, expect, it } from 'vitest';
import { BOUT, HALTED, refusalOf, setup, wroteNothing } from './clock-late-press.fixtures';
import { teamBout as forfeitBout, written } from './match-forfeits.team.fixtures';
import { timeLimitResult } from './time-limit-result';

/**
 * The End of a survivor bout (slice 3 plan, S3; rulings 1236, 1289, 1290).
 *
 * Lyon (red) leads Paris (blue) 9-3 under "each team on its own, 5 points", and nobody is out. A
 * survivor bout ends when a team is out, never early on the board: the End is refused while time
 * is left (1289) and, in a phase with no time limit, always (1290). Once a limit has run out the
 * board decides, as in every bout (1236). A bout of an individual Tournament holding a club's
 * survivor rule ends on the board as before (call 8): survivor needs both sides to be teams.
 */
const OWN = { count: 'points', every: 5, who: 'own' };
const NO_LIMIT = { pool: null, bracket: null, finals: null };

/** The bout's copy of its rules: survivor, and the default 90 seconds unless `limits` says. */
const rules = (limits?: typeof NO_LIMIT) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: { teamSwap: OWN, ...(limits && { timeLimitsSeconds: limits }) },
  },
  scoring_config_json: {},
});

const TEAMS = {
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'team-lyon',
  blue_team_id: 'team-paris',
  winner_registration_id: null,
  winner_team_id: null,
};
const INDIVIDUAL = {
  red_registration_id: 'reg-red',
  blue_registration_id: 'reg-blue',
  red_team_id: null,
  blue_team_id: null,
  winner_registration_id: null,
  winner_team_id: null,
};

/** Lyon 9, Paris 3, in a Pool, in play. */
const bout = (sides: typeof TEAMS | typeof INDIVIDUAL, limits?: typeof NO_LIMIT) => ({
  ...sides,
  status: 'running',
  red_score: 9,
  blue_score: 3,
  match_number_label: 'L1-P1-M1',
  phases: { type: 'pool' },
  match_rules: rules(limits),
});

const TIME_LEFT = 30_000;
const TIME_UP = 90_000;
const lyonWins = { winner_registration_id: null, winner_team_id: 'team-lyon' };

describe('ruling 1289: a survivor bout with time left', () => {
  it('9-3, nobody out: the End is refused time_not_finished', () => {
    expect(timeLimitResult(bout(TEAMS), 0, TIME_LEFT)).toEqual({
      refuse: { reason: 'time_not_finished' },
    });
  });

  it('the same bout at its time: the board decides, Lyon wins time_limit (ruling 1236)', () => {
    expect(timeLimitResult(bout(TEAMS), 0, TIME_UP)).toEqual({
      complete: { ...lyonWins, end_reason: 'time_limit' },
    });
  });

  it('an individual bout holding a club’s survivor rule, with time left: the leader, as today', () => {
    expect(timeLimitResult(bout(INDIVIDUAL), 0, TIME_LEFT)).toEqual({
      complete: {
        winner_registration_id: 'reg-red',
        winner_team_id: null,
        end_reason: 'time_limit',
      },
    });
  });

  it('through the clock: refused time_not_finished, and nothing is written', async () => {
    const { db, clock } = setup(HALTED, {
      ...TEAMS,
      match_rules: rules(),
      red_score: 9,
      blue_score: 3,
    });

    expect(await refusalOf(clock.clockAction(BOUT, 'end'))).toEqual({
      status: 400,
      code: 'time_not_finished',
    });
    wroteNothing(db);
  });
});

describe('ruling 1290: a survivor bout in a phase with no time limit', () => {
  it('9-3, nobody out: the End is refused time_not_finished, however long it ran', () => {
    expect(timeLimitResult(bout(TEAMS, NO_LIMIT), 0, 3_600_000)).toEqual({
      refuse: { reason: 'time_not_finished' },
    });
  });

  it('an individual bout with no limit at 9-3: the leader, as today', () => {
    expect(timeLimitResult(bout(INDIVIDUAL, NO_LIMIT), 0, TIME_LEFT)).toEqual({
      complete: {
        winner_registration_id: 'reg-red',
        winner_team_id: null,
        end_reason: 'time_limit',
      },
    });
  });

  it('through the clock: refused time_not_finished, and nothing is written', async () => {
    const { db, clock } = setup(HALTED, {
      ...TEAMS,
      match_rules: rules(NO_LIMIT),
      red_score: 9,
      blue_score: 3,
    });

    expect(await refusalOf(clock.clockAction(BOUT, 'end'))).toEqual({
      status: 400,
      code: 'time_not_finished',
    });
    wroteNothing(db);
  });

  it('the exit: the organiser’s override names Lyon; the End after it completes nothing more', async () => {
    // The forfeit harness's team ids: Lyon is `team-red`, Paris `team-blue`.
    const survivor = {
      ...bout(TEAMS, NO_LIMIT),
      red_team_id: 'team-red',
      blue_team_id: 'team-blue',
    };
    const { db, forfeit } = forfeitBout({ bout: survivor });

    await forfeit({
      forfeitingTeamId: 'team-blue',
      reason: 'admin_correction',
      explicitScores: { forfeitingScore: 3, opponentScore: 9 },
    });

    const [completed] = written(db, 'matches', 'update');
    expect(completed).toMatchObject({
      status: 'completed',
      winner_registration_id: null,
      winner_team_id: 'team-red',
      red_score: 9,
      blue_score: 3,
      end_reason: 'override',
    });
    expect(timeLimitResult({ ...survivor, ...completed }, 0, TIME_LEFT)).toEqual({ complete: {} });
  });
});
