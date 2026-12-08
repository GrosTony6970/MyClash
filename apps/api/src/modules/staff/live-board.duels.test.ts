import { beforeEach, describe, expect, it } from 'vitest';
import { selectsFor } from '../../common/testing/supabase-chain';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { assembleBoardRows } from './live-board';
import { base, match } from './live-board.fixtures';
import { boardTables, build, EVENT, matchRow, req } from './staff.service.live-board.harness';

/**
 * The organiser's live board (its rows, its cards and the wall) sends each bout's board fields
 * (slice 6 plan, B10b; call 44): a running duel bout's open duel's points with the pill "Duel N of
 * M · a–b", so the row carries the duels won, the flag of its copy, the current duel and the
 * phase's count. Lyon Blades lead 2 duels to 1, 3–2 in duel 4; the bracket fights 4, the finals 3.
 */

const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const ROUNDS = {
  red_score: 3,
  blue_score: 2,
  red_round_wins: 2,
  blue_round_wins: 1,
  current_round: 2,
};

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
});

describe('the live board row of a bout', () => {
  it('a Final of duels: its points, its duels won, the flag, the duel and the finals’ count', () => {
    const input = base();
    input.matches = [
      match({
        ...ROUNDS,
        match_number_label: 'Final',
        phases: { type: 'single_elim' },
        match_rules: { ruleset_config: DUELS },
      }),
    ];

    expect(assembleBoardRows(input)[0]!.currentMatch).toMatchObject({
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      blueRoundWins: 1,
      duels: true,
      currentRound: 2,
      duelCount: 3,
    });
  });

  it('an individual best-of-3 is no duel bout, though it has round wins (the anti-goal)', () => {
    const input = base();
    input.matches = [
      match({ ...ROUNDS, phases: { type: 'pool' }, match_rules: { ruleset_config: BEST_OF_3 } }),
    ];

    expect(assembleBoardRows(input)[0]!.currentMatch).toMatchObject({
      redScore: 3,
      blueScore: 2,
      redRoundWins: 2,
      duels: false,
      duelCount: null,
    });
    expect(warnings()).toEqual([]);
  });

  it('a bout with no copy (a fault): no duels, and one line naming it', () => {
    const input = base();
    input.matches = [match({ ...ROUNDS, match_rules: null })];

    expect(assembleBoardRows(input)[0]!.currentMatch).toMatchObject({ duels: false });
    expect(warnings()).toEqual(['Bout m1 holds no copy of its rules: listed with no duels']);
  });

  it('is read with the round wins, the current duel and the copy, beside the label and phase', async () => {
    const { svc, supabase } = build(
      boardTables({ matches: { rows: [matchRow('m1', { status: 'running' })] } }),
    );

    await svc.getLiveBoard(req, EVENT);

    expect(selectsFor(supabase.from, 'matches')).toContain(
      'id,lice_id,status,red_score,blue_score,match_number_label,scheduled_at,started_at,ended_at,pool_id,phase_id,planned_duration_override_minutes,' +
        'red_round_wins, blue_round_wins, current_round,match_rules(ruleset_config),' +
        'bracket_slots(round),swiss_rounds(round_number),pools(name,sort_order),phases(type,config_json,tournaments(name,weapon)),red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url)',
    );
  });
});
