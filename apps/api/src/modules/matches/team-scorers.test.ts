import type { BoutScorers, TeamScorers } from '@myclash/types/public-team';
import type { Exchange, Match } from '@myclash/rulesets';
import { describe, expect, it } from 'vitest';
import { builtInResolver } from './built-in-resolver.fixtures';
import { RUNNING_EVENT, setup } from './scoring.service.corrections.fixtures';
import {
  ANNA,
  BEN,
  BOUT,
  CHLOE,
  GENERIC_RULES,
  LYON,
  PARIS,
  TEAMS,
  hit,
  onPiste,
  setupSheets,
  stamped,
  teamBout,
  teamCard,
  tfRules,
} from './team-scorers.fixtures';

/**
 * "Who scored" adds up to the board (slice 4 plan, calls 15, 16; rulings 1249, 1299): on each
 * side, in each round, what the rows scored plus what the cards added is that round's board. Paris
 * names Xavier here, so both sides have a table; Paris's hits are stamped with a number only.
 */

const XAVIER = {
  id: 'slot-xavier',
  position: 1,
  person_id: 'person-xavier',
  is_captain: false,
  retired_at: null,
  persons: { given_name: 'Xavier', family_name: 'Petit', global_person_id: null },
};
const BOTH_NAMED = TEAMS.map((team) =>
  team.id === PARIS ? { ...team, team_slots: [XAVIER] } : team,
);

/** What a side's rows scored in `round`, plus what its cards added there. */
function counted(table: TeamScorers | null, round: number): number {
  const rows = table?.rows ?? [];
  const scored = rows.reduce(
    (sum, row) => sum + row.byRound.find((r) => r.round === round)!.scored,
    0,
  );
  return scored + (table?.fromCards.find((c) => c.round === round)?.points ?? 0);
}

/** Each round's board, as the answer gives it, against what each side's table adds up to. */
const sums = (answer: BoutScorers) =>
  answer.rounds.map(({ round, red, blue }) => ({
    round,
    red: [red, counted(answer.red, round)],
    blue: [blue, counted(answer.blue, round)],
  }));

/** The board the scorer itself gives this sheet, on the bout in play. */
async function boardOf(bout: Record<string, unknown>, sheet: object[], cards: object[] = []) {
  const playing = { ...bout, status: 'running', winner_team_id: null, end_reason: null };
  return setup(playing, sheet as never, RUNNING_EVENT, cards as never).service.recomputeMatchScore(
    BOUT,
  );
}

describe('a team bout of one round', () => {
  it('TF_v1: each side`s rows and cards add up to the board the scorer gives', async () => {
    const afterblow = { ...hit(3, 'red', 3), type: 'afterblow', afterblow_value: 1 };
    const double = { ...hit(4, 'red', 0), type: 'double', first_striker_color: null };
    const sheet = [
      onPiste(1, 'red', 3, [ANNA, 1]),
      onPiste(2, 'blue', 2, [BEN, 2]),
      stamped(afterblow, [BEN, 2], 1),
      stamped(double, [ANNA, 1], 1),
      stamped(hit(5, 'red', 1), null, null),
    ];
    const cards = [teamCard('c1', LYON, -1)];
    const board = await boardOf(teamBout(), sheet, cards);
    expect(board).toEqual({ redScore: 6, blueScore: 3 });
    const bout = teamBout({ red_score: board.redScore, blue_score: board.blueScore });

    const answer = await setupSheets([bout], sheet, cards, BOTH_NAMED).answer();

    expect(answer.rounds).toHaveLength(1);
    expect(sums(answer)).toEqual([{ round: 1, red: [6, 6], blue: [3, 3] }]);
    expect(answer.red?.rows.map((row) => row.byRound)).toEqual([
      [{ round: 1, scored: 3, taken: 0 }],
      [{ round: 1, scored: 3, taken: 3 }],
      [{ round: 1, scored: 1, taken: 0 }],
    ]);
  });

  it('Generic: an afterblow and a 3-point button count as Generic counts them, not as pressed', async () => {
    // The stored deltas hold the buttons as pressed; Generic counts every hit at 2.
    const pressed = (row: object, red: number, blue: number) => ({
      ...row,
      red_score_delta: red,
      blue_score_delta: blue,
    });
    const afterblow = { ...hit(1, 'red', 3), type: 'afterblow', afterblow_value: 2 };
    const sheet = [
      pressed(stamped(afterblow, [ANNA, 1], 1), 3, 2),
      pressed(onPiste(2, 'blue', 3, [BEN, 2]), 0, 3),
      pressed(onPiste(3, 'red', 1, [BEN, 2]), 1, 0),
    ];
    const generic = teamBout({ match_rules: GENERIC_RULES });
    const board = await boardOf(generic, sheet);
    expect(board).toEqual({ redScore: 4, blueScore: 2 });
    const bout = { ...generic, red_score: board.redScore, blue_score: board.blueScore };

    const answer = await setupSheets([bout], sheet, [], BOTH_NAMED).answer();

    expect(sums(answer)).toEqual([{ round: 1, red: [4, 4], blue: [2, 2] }]);
    expect(answer.red?.rows.map((row) => [row.name, row.scored, row.taken])).toEqual([
      ['Anna Martin', 2, 0],
      ['Ben Martin', 2, 2],
    ]);
  });
});

describe('ruling 1299: a best-of bout, by round', () => {
  // Lyon beats Paris 2 rounds to 1: 5-3, 2-5 (a card of Lyon's in round 2), 5-4.
  const sheet = [
    onPiste(1, 'red', 3, [ANNA, 1], 1),
    onPiste(2, 'red', 2, [BEN, 2], 1),
    onPiste(3, 'blue', 3, [BEN, 2], 1),
    onPiste(4, 'red', 3, [CHLOE, 2], 2),
    onPiste(5, 'blue', 5, [ANNA, 1], 2),
    onPiste(6, 'red', 2, [ANNA, 1], 3),
    onPiste(7, 'red', 3, [CHLOE, 2], 3),
    onPiste(8, 'blue', 4, [ANNA, 1], 3),
  ];
  // Completed, as the server writes it: the last round's close appends it to `rounds_json` too
  // (`buildRoundClosure`), so every round reads from its snapshot. The open round's board (the
  // bout's own score) is `priced-sheets.test.ts`' case, on a bout in play.
  const bout = teamBout({
    match_rules: tfRules(3, { pointCap: 5 }),
    end_reason: 'first_to_points',
    current_round: 3,
    rounds_json: [
      { round: 1, redScore: 5, blueScore: 3, winnerColor: 'red', endReason: 'first_to_points' },
      { round: 2, redScore: 2, blueScore: 5, winnerColor: 'blue', endReason: 'first_to_points' },
      { round: 3, redScore: 5, blueScore: 4, winnerColor: 'red', endReason: 'first_to_points' },
    ],
    red_score: 5,
    blue_score: 4,
    red_round_wins: 2,
    blue_round_wins: 1,
  });
  const cards = [teamCard('c1', LYON, -1, 2)];

  it('each round`s rows and cards add up to that round`s board, closed rounds from their snapshots', async () => {
    const answer = await setupSheets([bout], sheet, cards, BOTH_NAMED).answer();

    expect(sums(answer)).toEqual([
      { round: 1, red: [5, 5], blue: [3, 3] },
      { round: 2, red: [2, 2], blue: [5, 5] },
      { round: 3, red: [5, 5], blue: [4, 4] },
    ]);
    expect(answer.roundsWon).toEqual({ red: 2, blue: 1 });
  });

  it('a card of round 2 is in round 2`s "from cards" only', async () => {
    const answer = await setupSheets([bout], sheet, cards, BOTH_NAMED).answer();

    expect(answer.red?.fromCards).toEqual([
      { round: 1, points: 0 },
      { round: 2, points: -1 },
      { round: 3, points: 0 },
    ]);
  });

  it('each row`s total is the sum of its rounds, and the top scorer reads the totals', async () => {
    const answer = await setupSheets([bout], sheet, cards, BOTH_NAMED).answer();

    expect(answer.red?.rows).toEqual([
      {
        name: 'Anna Martin',
        position: 1,
        removed: false,
        // Her public fighter page (A5); Ben and Chloé have no Global Person.
        fighterSlug: 'anna-martin',
        byRound: [
          { round: 1, scored: 3, taken: 0 },
          { round: 2, scored: 0, taken: 5 },
          { round: 3, scored: 2, taken: 4 },
        ],
        scored: 5,
        taken: 9,
      },
      {
        name: 'Ben Martin',
        position: 2,
        removed: false,
        fighterSlug: null,
        byRound: [
          { round: 1, scored: 2, taken: 3 },
          { round: 2, scored: 0, taken: 0 },
          { round: 3, scored: 0, taken: 0 },
        ],
        scored: 2,
        taken: 3,
      },
      {
        name: 'Chloé Martin',
        position: 2,
        removed: false,
        fighterSlug: null,
        byRound: [
          { round: 1, scored: 0, taken: 0 },
          { round: 2, scored: 3, taken: 0 },
          { round: 3, scored: 3, taken: 0 },
        ],
        scored: 6,
        taken: 0,
      },
    ]);
    // Anna scored the most in round 3; Chloé the most over the bout.
    expect(answer.red?.top).toEqual({ scored: 6, names: ['Chloé Martin'] });
  });
});

describe('call 16: a board that counts down', () => {
  it('the rows add up to the points each side earned, the scorer`s own target points', async () => {
    const countdown = tfRules(1, {
      pointCap: 5,
      scoringDirection: 'reverse_zero_loses',
      maxDoubleHits: null,
    });
    const sheet = [
      onPiste(1, 'red', 2, [ANNA, 1]),
      onPiste(2, 'blue', 1, [BEN, 2]),
      onPiste(3, 'red', 1, [BEN, 2]),
    ];
    const bout = teamBout({ match_rules: countdown, red_score: 4, blue_score: 2 });
    const ruleset = await builtInResolver().resolve('TF_v1', '1.1.0');
    const match = { phaseType: 'pool', redTeamSize: 3, blueTeamSize: 3 } as Match;
    const exchanges = sheet.map(
      (row) =>
        ({
          id: row.id,
          type: row.type,
          firstStrikerColor: row.first_striker_color,
          firstStrikeValue: row.first_strike_value,
          afterblowValue: row.afterblow_value,
          voided: false,
        }) as Exchange,
    );
    const score = ruleset!.computeMatchScore(match, exchanges, 'full', countdown.ruleset_config);

    const answer = await setupSheets([bout], sheet, [], BOTH_NAMED).answer();

    const total = (table: TeamScorers | null) =>
      (table?.rows ?? []).reduce((sum, row) => sum + row.scored, 0);
    expect([total(answer.red), total(answer.blue)]).toEqual([3, 1]);
    expect([score.redTargetPoints, score.blueTargetPoints]).toEqual([3, 1]);
    // The board counts what is left: it is not what the rows add up to.
    expect(answer.rounds).toEqual([{ round: 1, red: 4, blue: 2, zeroed: false }]);
  });
});

describe('a round the doubles limit zeroed', () => {
  it('is marked zeroed, and its hits are still listed', async () => {
    const double = (seq: number) => ({
      ...onPiste(seq, 'red', 0, [BEN, 2]),
      type: 'double',
      first_striker_color: null,
    });
    const sheet = [onPiste(1, 'red', 3, [ANNA, 1]), double(2), double(3)];
    const bout = teamBout({
      match_rules: tfRules(1, { maxDoubleHits: 2 }),
      end_reason: 'max_doubles',
      winner_team_id: null,
      red_score: 0,
      blue_score: 0,
    });

    const answer = await setupSheets([bout], sheet).answer();

    expect(answer.rounds).toEqual([{ round: 1, red: 0, blue: 0, zeroed: true }]);
    expect(answer.red?.rows.map((row) => [row.name, row.scored])).toEqual([
      ['Anna Martin', 3],
      ['Ben Martin', 0],
    ]);
  });
});
