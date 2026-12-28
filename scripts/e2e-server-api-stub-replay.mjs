/**
 * The finished bouts of `e2e-server-api-stub.mjs` that have hits: a page of a bout is drawn on the
 * server, so a story of its line, its list and its replay finds its rows here.
 *
 * `bout-comeback`: Léa Fontaine is 1–5 down after four hits, and beats Marc Petit 7–6. One round, with
 * the time of each hit; hit 7 is a double.
 * `bout-given-up`: the first three hits of the same bout, and then Marc Petit gives up: it does not play.
 * `bout-best-of-3`: Léa Fontaine beats Marc Petit 2–1 in rounds, in the Pools. Their hits are numbered
 * 1 to 9, round 2 is the hits 4 and 5, and hit 7 is a double.
 * `bout-of-duels`: Les Cèdres and Les Cygnes noirs win a duel each of two, and Les Cèdres the extra one.
 * Their second duel was lost and never fought: it has no hit.
 * `bout-of-ten-duels`: the same two teams, five duels each of ten, and the extra one. It has 25 hits, and
 * plays in 15 seconds. The fourth duel was never fought.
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

/** One hit for each: who, for how many points, at which second of the bout's clock. */
const timedHits = (...hits) =>
  hits.map(([who, points, second], index) => ({
    ...hitsOf(who)[0],
    id: `hit-${index + 1}`,
    sequence: index + 1,
    occurredAt: at(index + 1),
    clockTimeMs: second * 1_000,
    scoreDelta: who === 'D' ? null : points,
  }));

const closed = (round, redScore, blueScore, winnerColor, endReason = 'first_to_points') => ({
  round,
  redScore,
  blueScore,
  winnerColor,
  endReason,
});

const ONE = { pool: 1, bracket: 1, finals: 1 };
const matchFormat = {
  scoringDirection: 'normal',
  scoringUnit: 'points',
  pointCap: 3,
  maxDoubleHits: 4,
  maxDoubleHitOutcome: 'double_loss_zero_scores',
  bestOf: { pool: 3, bracket: 3, finals: 3 },
};
const duels = (count) => {
  const phase = { count, fightAll: false };
  return { ...matchFormat, bestOf: ONE, teamDuels: { pool: phase, bracket: phase, finals: phase } };
};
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

/** Two teams, and no Fighter's Registration. */
const TEAMS = {
  red_registration_id: null,
  blue_registration_id: null,
  winner_registration_id: null,
  red_team_id: 'team-cedres',
  blue_team_id: 'team-cygnes',
  winner_team_id: 'team-cedres',
};

/** Whose names a summary holds: a team or a Registration on each side, as the API says it. */
export const sidesOf = (row) => ({
  redSideId: row.red_team_id ?? row.red_registration_id,
  blueSideId: row.blue_team_id ?? row.blue_registration_id,
});

const TEN_AND_ONE = ['RR', 'BB', 'RBR', '', 'RR', 'BBB', 'RDR', 'BRB', 'BB', 'RR', 'RBR'];
/** The ten duels and the extra one, each closed on its hits; blue is given the one nobody fought. */
const tenAndOne = TEN_AND_ONE.map((hits, index) => {
  const [red, blue] = ['R', 'B'].map((who) => hits.split(who).length - 1);
  const end = hits === '' ? 'duel_lost' : 'time_limit';
  return closed(index + 1, red, blue, red > blue ? 'red' : 'blue', end);
});

export const REPLAY_BOUTS = {
  'bout-comeback': {
    names: ['Léa Fontaine', 'Marc Petit'],
    row: { red_score: 7, blue_score: 6, current_round: 1 },
    summary: {
      roundCode: 'LSW-SF1',
      phaseType: 'single_elim',
      matchLabel: '1',
      roundToken: 'SF',
      weapon: 'Longsword',
      matchFormat: { ...matchFormat, pointCap: 7, bestOf: ONE },
    },
    exchanges: timedHits(
      ['B', 2, 9],
      ['R', 1, 21],
      ['B', 1, 34],
      ['B', 2, 52],
      ['R', 1, 70],
      ['R', 2, 83],
      ['D', 0, 95],
      ['R', 1, 112],
      ['B', 1, 131],
      ['R', 2, 161],
    ),
  },
  'bout-given-up': {
    names: ['Léa Fontaine', 'Marc Petit'],
    row: { red_score: 2, blue_score: 1, current_round: 1, end_reason: 'forfeit' },
    summary: { phaseType: 'pool', matchLabel: '1', poolName: 'Pool 3', weapon: 'Longsword' },
    exchanges: timedHits(['R', 1, 9], ['B', 1, 21], ['R', 1, 34]),
  },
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
      ...TEAMS,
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
      matchFormat: duels(2),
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
  'bout-of-ten-duels': {
    names: ['Les Cèdres', 'Les Cygnes noirs'],
    row: {
      ...TEAMS,
      red_score: 2,
      blue_score: 1,
      current_round: 11,
      red_round_wins: 6,
      blue_round_wins: 5,
      rounds_json: tenAndOne,
    },
    summary: {
      bestOf: 10,
      phaseType: 'single_elim',
      matchLabel: 'SF1',
      redColour: 'teal',
      blueColour: 'violet',
      matchFormat: duels(10),
    },
    exchanges: hitsOf(...TEN_AND_ONE),
    scorers: { rounds: [], roundsWon: { red: 6, blue: 5 }, red: null, blue: null, duels: [] },
  },
};
