/**
 * The finished bouts of several rounds of `e2e-server-api-stub.mjs`, with their hits: a page of a bout
 * is drawn on the server, so a story of its line and its list finds its rows here.
 *
 * `bout-best-of-3`: Léa Fontaine beats Marc Petit 2–1 in rounds, in the Pools. Their hits are numbered
 * 1 to 9, round 2 is the hits 4 and 5, and hit 7 is a double.
 * `bout-of-duels`: Les Cèdres and Les Cygnes noirs win a duel each of two, and Les Cèdres the extra one.
 * Their second duel was lost and never fought: it has no hit.
 */
const at = (n) => new Date(Date.UTC(2026, 11, 26, 9, 0, n * 20)).toISOString();

/** One string for each round: R is red's hit, B blue's, D a double. */
const hitsOf = (...rounds) =>
  rounds
    .flatMap((hits, index) => [...hits].map((who) => ({ who, round: index + 1 })))
    .map(({ who, round }, index) => ({
      id: `hit-${index + 1}`,
      sequence: index + 1,
      type: who === 'D' ? 'double' : 'clean',
      voided: false,
      occurredAt: at(index + 1),
      clockTimeMs: null,
      scoringSide: who === 'D' ? null : who === 'R' ? 'red' : 'blue',
      scoreDelta: who === 'D' ? null : 1,
      defenderDelta: null,
      round_number: round,
    }));

const closed = (round, redScore, blueScore, winnerColor, endReason = 'first_to_points') => ({
  round,
  redScore,
  blueScore,
  winnerColor,
  endReason,
});

const matchFormat = {
  scoringDirection: 'normal',
  scoringUnit: 'points',
  pointCap: 3,
  maxDoubleHits: 4,
  maxDoubleHitOutcome: 'double_loss_zero_scores',
  bestOf: { pool: 3, bracket: 3, finals: 3 },
};
const twoDuels = { count: 2, fightAll: false };
const duel = (number, red, blue, redScore, blueScore, winner, more = {}) => ({
  duel: number,
  red: { name: red, position: number, removed: false },
  blue: { name: blue, position: number, removed: false },
  redScore,
  blueScore,
  winner,
  lost: null,
  extra: false,
  ...more,
});

export const REPLAY_BOUTS = {
  'bout-best-of-3': {
    names: ['Léa Fontaine', 'Marc Petit'],
    row: {
      red_score: 3,
      blue_score: 0,
      current_round: 3,
      red_round_wins: 2,
      blue_round_wins: 1,
      rounds_json: [
        closed(1, 2, 1, 'red', 'time_limit'),
        closed(2, 0, 2, 'blue', 'time_limit'),
        closed(3, 3, 0, 'red'),
      ],
    },
    summary: { bestOf: 3, phaseType: 'pool', matchFormat },
    exchanges: hitsOf('RBR', 'BB', 'RDRR'),
  },
  'bout-of-duels': {
    names: ['Les Cèdres', 'Les Cygnes noirs'],
    row: {
      red_registration_id: null,
      blue_registration_id: null,
      winner_registration_id: null,
      red_team_id: 'team-cedres',
      blue_team_id: 'team-cygnes',
      winner_team_id: 'team-cedres',
      red_score: 2,
      blue_score: 1,
      current_round: 3,
      red_round_wins: 2,
      blue_round_wins: 1,
      rounds_json: [
        closed(1, 3, 1, 'red'),
        closed(2, 0, 0, 'blue', 'duel_lost'),
        closed(3, 2, 1, 'red', 'time_limit'),
      ],
    },
    summary: {
      bestOf: 2,
      phaseType: 'single_elim',
      matchLabel: 'SF1',
      redColour: 'teal',
      blueColour: 'violet',
      matchFormat: {
        ...matchFormat,
        bestOf: { pool: 1, bracket: 1, finals: 1 },
        teamDuels: { pool: twoDuels, bracket: twoDuels, finals: twoDuels },
      },
    },
    exchanges: hitsOf('RRBR', '', 'BRR'),
    scorers: {
      rounds: [],
      roundsWon: { red: 2, blue: 1 },
      red: null,
      blue: null,
      duels: [
        duel(1, 'Léa Fontaine', 'Tom Mercier', 3, 1, 'red'),
        duel(2, 'Anna Roussel', 'Marc Petit', 0, 0, 'blue', { lost: 'red' }),
        duel(3, 'Léa Fontaine', 'Marc Petit', 2, 1, 'red', { extra: true }),
      ],
    },
  },
};
