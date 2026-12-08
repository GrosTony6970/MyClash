import { beforeEach, describe, expect, it } from 'vitest';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { buildTournamentReports } from './archive-reports';
import type { ArchiveRow, ArchiveTables } from './archive.types';

/**
 * The human results report prints a series of duels' duels won (slice 6 plan, B10b; call 37):
 * Lyon Blades beat Paris Fers 2 duels to 1, their last duel's points 3–5. The bout's copy (its
 * `match_rules` row) says it is one. An individual best-of-3 prints its last round's points, as
 * before (the anti-goal), though it has round wins too. The raw `matches.csv` stays raw.
 */

const DUELS = {
  matchFormat: {
    teamDuels: {
      pool: { count: 3, fightAll: true },
      bracket: { count: 3, fightAll: false },
      finals: { count: 3, fightAll: false },
    },
  },
};
const BEST_OF_3 = { matchFormat: { bestOf: { pool: 3, bracket: 3, finals: 3 } } };

const TOURNAMENT: ArchiveRow = { id: 't-1', name: 'Team Open', weapon: 'longsword' };

const bout = (id: string, label: string, rules: string): ArchiveRow => ({
  id,
  phase_id: 'ph-1',
  pool_id: 'pool-1',
  match_number_label: label,
  status: 'completed',
  red_score: 3,
  blue_score: 5,
  red_round_wins: 2,
  blue_round_wins: 1,
  match_rules_id: rules,
});

function tables(matches: ArchiveRow[], more: Partial<ArchiveTables> = {}): ArchiveTables {
  return {
    persons: [],
    registrations: [],
    teams: [],
    phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
    pools: [{ id: 'pool-1', sort_order: 0 }],
    bracketSlots: [],
    swissRounds: [],
    matchRules: [
      { id: 'rules-duels', ruleset_config: DUELS },
      { id: 'rules-best-of', ruleset_config: BEST_OF_3 },
    ],
    matchForfeits: [],
    matches,
    exchanges: [],
    ...more,
  } as unknown as ArchiveTables;
}

/** The two score cells of each data row of a CSV, at `at` (0-based). */
const scores = (csv: string, at: number) =>
  csv
    .split('\n')
    .slice(1)
    .map((line) => line.split(',').slice(at, at + 2));

let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf('ListBoard');
});

describe('the results report of a series of duels', () => {
  it('prints a duel bout’s duels won, and a best-of’s last round’s points', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([bout('m-1', 'L1-P1-M1', 'rules-duels'), bout('m-2', 'L1-P1-M2', 'rules-best-of')]),
    );

    // score_1, score_2 are the 5th and 6th columns of the results report.
    expect(scores(reports.resultsCsv, 4)).toEqual([
      ['2', '1'],
      ['3', '5'],
    ]);
    expect(warnings()).toEqual([]);
  });

  it('keeps the raw bouts report raw: the duel bout’s red_score and blue_score', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([bout('m-1', 'L1-P1-M1', 'rules-duels')]),
    );

    // red_score, blue_score are the 9th and 10th columns of matches.csv.
    expect(scores(reports.matchesCsv, 8)).toEqual([['3', '5']]);
  });

  it('a bout whose copy is not in the archive: its scores, and one line naming it', () => {
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([bout('m-1', 'L1-P1-M1', 'rules-gone')]),
    );

    expect(scores(reports.resultsCsv, 4)).toEqual([['3', '5']]);
    expect(warnings()).toEqual(['Bout m-1 holds no copy of its rules: listed with no duels']);
  });
});

/**
 * The rankings report sums a duel bout's points as the standings do (`boutPoints`, calls 19, 24,
 * 25): Lyon Blades beat Paris Fers 5–2, 4–1, then lost 3–5, so Lyon scored 12 and conceded 8; the
 * row holds only the last duel's 3–5. An individual best-of-3 keeps its last round's points.
 */
describe('the rankings report of a series of duels', () => {
  const TEAMS = [
    { id: 'tm-lyon', tournament_id: 't-1', name: 'Lyon Blades' },
    { id: 'tm-paris', tournament_id: 't-1', name: 'Paris Fers' },
  ];
  const duel = (round: number, red: number, blue: number) => ({
    round,
    redScore: red,
    blueScore: blue,
  });
  const teamBout = (over: ArchiveRow): ArchiveRow => ({
    ...bout('m-1', 'L1-P1-M1', 'rules-duels'),
    red_team_id: 'tm-lyon',
    blue_team_id: 'tm-paris',
    winner_team_id: 'tm-lyon',
    current_round: 3,
    rounds_json: [duel(1, 5, 2), duel(2, 4, 1), duel(3, 3, 5)],
    ...over,
  });
  const rankings = (csv: string) => csv.split('\n').slice(1);

  it('sums a duel bout’s duels, not its last duel’s points', () => {
    const reports = buildTournamentReports(TOURNAMENT, tables([teamBout({})], { teams: TEAMS }));

    expect(rankings(reports.rankingsCsv)).toEqual(['1,Lyon Blades,1,12,8', '2,Paris Fers,0,8,12']);
    expect(warnings()).toEqual([]);
  });

  it('adds the score a forfeit wrote at a break, by the bout’s live forfeit’s policy', () => {
    // Paris forfeited after duel 1: the forfeit wrote 6–0 into the row, a duel of its own.
    const forfeited = teamBout({
      current_round: 1,
      rounds_json: [duel(1, 5, 2)],
      red_score: 6,
      blue_score: 0,
    });
    const forfeit = {
      id: 'f-1',
      match_id: 'm-1',
      reason: 'voluntary',
      score_policy: 'fixed_loss',
      voided_at: null,
      replaced_at: null,
    };
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([forfeited], { teams: TEAMS, matchForfeits: [forfeit] }),
    );

    expect(rankings(reports.rankingsCsv)).toEqual(['1,Lyon Blades,1,11,2', '2,Paris Fers,0,2,11']);
  });

  it('an override adds no point: only the duels as fought (call 25)', () => {
    // The organiser gave the bout to Paris during duel 2, at 1–4: the override's row adds nothing,
    // the open duel's hits neither. Its record is not a forfeit, so no policy counts it.
    const overridden = teamBout({
      current_round: 2,
      rounds_json: [duel(1, 5, 2)],
      red_score: 1,
      blue_score: 4,
      end_reason: 'override',
      winner_team_id: 'tm-paris',
    });
    const override = {
      id: 'f-2',
      match_id: 'm-1',
      reason: 'admin_correction',
      score_policy: 'explicit',
      voided_at: null,
      replaced_at: null,
    };
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([overridden], { teams: TEAMS, matchForfeits: [override] }),
    );

    expect(rankings(reports.rankingsCsv)).toEqual(['1,Paris Fers,1,2,5', '2,Lyon Blades,0,5,2']);
  });

  it('an individual best-of-3 ranks its last round’s points, as before (the anti-goal)', () => {
    const bestOf = {
      ...bout('m-2', 'L1-P1-M2', 'rules-best-of'),
      red_registration_id: 'reg-anna',
      blue_registration_id: 'reg-chloe',
      winner_registration_id: 'reg-chloe',
      current_round: 3,
      rounds_json: [duel(1, 5, 2), duel(2, 4, 1), duel(3, 3, 5)],
    };
    const registrations = [
      { id: 'reg-anna', tournament_id: 't-1', person_id: 'p-anna' },
      { id: 'reg-chloe', tournament_id: 't-1', person_id: 'p-chloe' },
    ];
    const persons = [
      { id: 'p-anna', given_name: 'Anna', family_name: 'Martin' },
      { id: 'p-chloe', given_name: 'Chloé', family_name: 'Roux' },
    ];
    const reports = buildTournamentReports(
      TOURNAMENT,
      tables([bestOf], { registrations, persons }),
    );

    expect(rankings(reports.rankingsCsv)).toEqual(['1,Chloé Roux,1,5,3', '2,Anna Martin,0,3,5']);
  });
});
