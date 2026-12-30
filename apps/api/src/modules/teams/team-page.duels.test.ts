import { describe, expect, it } from 'vitest';
import {
  CORRECTED,
  CORRECTED_MID_DUEL,
  CORRECTION,
  DUELS_FORMAT,
  LYON_PARIS,
} from '../pool-standings/duel-points.fixtures';
import { teamBoutOf } from './team-page';

/**
 * A team's page, on bouts fought as a series of duels (slice 6, D12; calls 19, 24, 25). A best-of
 * of 1 is a single fight and carries no rounds won; a series of one duel is a series all the same
 * (`runsRounds`), so the page carries the duels each side won. A duel bout's points are the sum of
 * its duels; a best-of bout's are its last round's, as before.
 */
const oneDuel = { count: 1, fightAll: false };
const BOUT = {
  id: 'bout-1',
  status: 'completed',
  red_team_id: 'team-paris',
  blue_team_id: 'team-lyon',
  winner_team_id: 'team-lyon',
  end_reason: 'time_limit',
  red_score: 1,
  blue_score: 2,
  match_number_label: 'SF1',
  red_round_wins: 0,
  blue_round_wins: 1,
  red_team: { id: 'team-paris', name: 'Paris', color: 'red', logo_url: null },
  blue_team: { id: 'team-lyon', name: 'Lyon', color: 'blue', logo_url: null },
  phases: { type: 'single_elim', tournament_id: 'tournament-1', config_json: {} },
  match_rules: {
    ruleset_code: 'TF_v1',
    ruleset_version: '1.1.0',
    ruleset_config: {
      matchFormat: { teamDuels: { pool: oneDuel, bracket: oneDuel, finals: oneDuel } },
    },
    scoring_config_json: {},
  },
};

describe('teamBoutOf on a bout of one duel', () => {
  it('carries the duels each side won: Lyon won its one duel', () => {
    expect(teamBoutOf(BOUT, 'team-lyon')).toMatchObject({
      outcome: 'win',
      ownRoundsWon: 1,
      opponentRoundsWon: 0,
    });
  });
});

/** Lyon–Paris (`duel-points.fixtures.ts`) as the team page reads it, under `matchFormat`. */
const onPage = (
  row: Record<string, unknown>,
  matchFormat: Record<string, unknown>,
  forfeits: Array<Record<string, unknown>> = [],
) => ({
  ...row,
  match_number_label: 'L1-P1-M01',
  red_team: { id: 'team-lyon', name: 'Lyon', color: null, logo_url: null },
  blue_team: { id: 'team-paris', name: 'Paris', color: null, logo_url: null },
  phases: { type: 'pool', tournament_id: 'tournament-1', config_json: {} },
  match_rules: {
    ruleset_code: 'TF_v1',
    ruleset_version: '1.1.0',
    ruleset_config: { matchFormat },
    scoring_config_json: {},
  },
  match_forfeits: forfeits,
});

describe("teamBoutOf: a bout's points", () => {
  it('a duel bout, 5–2, 3–5, 5–4: Lyon reads 13–11, the sum of its duels', () => {
    expect(teamBoutOf(onPage(LYON_PARIS, DUELS_FORMAT), 'team-lyon')).toMatchObject({
      ownScore: 13,
      opponentScore: 11,
      ownRoundsWon: 2,
      opponentRoundsWon: 1,
    });
  });

  it("a best-of 3 team relay: its last round's, 5–4 (as before)", () => {
    const bestOf3 = { bestOf: { pool: 3, bracket: 3, finals: 3 } };

    expect(teamBoutOf(onPage(LYON_PARIS, bestOf3), 'team-lyon')).toMatchObject({
      ownScore: 5,
      opponentScore: 4,
      ownRoundsWon: 2,
    });
  });

  it('an admin_correction of 0–10 moves the result, never the points: 13–11 (call 25)', () => {
    const corrected = onPage(CORRECTED, DUELS_FORMAT, [CORRECTION]);

    expect(teamBoutOf(corrected, 'team-lyon')).toMatchObject({
      outcome: 'loss',
      ownScore: 13,
      opponentScore: 11,
    });
  });

  it('the same correction while duel 3 runs at 2–1 never enters the points either: 8–7', () => {
    const corrected = onPage(CORRECTED_MID_DUEL, DUELS_FORMAT, [CORRECTION]);

    expect(teamBoutOf(corrected, 'team-lyon')).toMatchObject({
      outcome: 'loss',
      ownScore: 8,
      opponentScore: 7,
    });
  });

  it('a winner decision while duel 3 stands at 2–1 keeps its points: 10–8 (ruling 2055)', () => {
    const decided = onPage({ ...CORRECTED_MID_DUEL, red_score: 2, blue_score: 1 }, DUELS_FORMAT, [
      { ...CORRECTION, reason: 'referee_decision', score_policy: 'keep_current' },
    ]);
    expect(teamBoutOf(decided, 'team-lyon')).toMatchObject({
      outcome: 'loss',
      ownScore: 10,
      opponentScore: 8,
    });
  });

  it('a forfeit at the break before duel 3, fixed_loss 0–10: its 0–10 is a duel of its own', () => {
    const atTheBreak = {
      ...LYON_PARIS,
      current_round: 2,
      rounds_json: LYON_PARIS.rounds_json.slice(0, 2),
      red_score: 0,
      blue_score: 10,
    };
    const forfeit = { ...CORRECTION, reason: 'injury', score_policy: 'fixed_loss' };

    expect(teamBoutOf(onPage(atTheBreak, DUELS_FORMAT, [forfeit]), 'team-lyon')).toMatchObject({
      ownScore: 8,
      opponentScore: 17,
    });
  });

  it('a voided forfeit is no forfeit: the break reads 8–7', () => {
    const atTheBreak = {
      ...LYON_PARIS,
      current_round: 2,
      rounds_json: LYON_PARIS.rounds_json.slice(0, 2),
      red_score: 3,
      blue_score: 5,
    };
    const voided = { ...CORRECTION, reason: 'injury', score_policy: 'fixed_loss', voided_at: 'x' };

    expect(teamBoutOf(onPage(atTheBreak, DUELS_FORMAT, [voided]), 'team-lyon')).toMatchObject({
      ownScore: 8,
      opponentScore: 7,
    });
  });

  it('a replaced forfeit is no forfeit either: the break reads 8–7', () => {
    const atTheBreak = {
      ...LYON_PARIS,
      current_round: 2,
      rounds_json: LYON_PARIS.rounds_json.slice(0, 2),
      red_score: 3,
      blue_score: 5,
    };
    const replaced = {
      ...CORRECTION,
      reason: 'injury',
      score_policy: 'fixed_loss',
      replaced_at: 'x',
    };

    expect(teamBoutOf(onPage(atTheBreak, DUELS_FORMAT, [replaced]), 'team-lyon')).toMatchObject({
      ownScore: 8,
      opponentScore: 7,
    });
  });
});
