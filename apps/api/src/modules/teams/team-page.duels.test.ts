import { describe, expect, it } from 'vitest';
import { teamBoutOf } from './team-page';

/**
 * A team's page, on a bout fought as a series of ONE duel (slice 6, D12). A best-of of 1 is a
 * single fight and carries no rounds won; a series of one duel is a series all the same
 * (`runsRounds`), so the page carries the duels each side won.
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
