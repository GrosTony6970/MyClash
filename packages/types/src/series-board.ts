/**
 * The board of a bout fought as a series of duels (slice 6 plan, D6; calls 19, 24, 25): what a
 * reader prints of it, read from its row. One owner for every reader: the Pool standings and the
 * team page in 6a, the hall TV's board in 6b (B8), the lists in B10. On a subpath: the types root
 * never reaches it, but `@myclash/ui`'s root does (the TV's board, call 44), so it ships to every
 * page of every app: keep it small. Nothing here is stored (hard rule 1): a duel's score is its
 * round's, snapshot in `rounds_json` when it closed, and the Match's points are summed at read.
 */

/** The columns of a `matches` row these read. `rounds_json` and `current_round` are a series'. */
export interface SeriesBoardRow {
  red_score: number | null;
  blue_score: number | null;
  current_round?: number | null;
  rounds_json?: unknown;
  /** `matches.end_reason`: `'override'` marks a row that holds a result override's score. */
  end_reason?: string | null;
}

/** One number per colour: points, or duels won. */
export interface ColourPair {
  red: number;
  blue: number;
}

/** The forfeit policy that keeps the row as it stood: the last closed duel's score (call 24). */
const KEEP_CURRENT = 'keep_current';

/** The end reason a result override writes on the row (the API's `forfeitEndReason`). */
const OVERRIDE = 'override';

const numberOr0 = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** The closed rounds of `rounds_json`; anything else counts for nothing. */
function closedRounds(raw: unknown): Array<{ round: number; red: number; blue: number }> {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const round = (entry ?? {}) as Record<string, unknown>;
    return {
      round: numberOr0(round['round']),
      red: numberOr0(round['redScore']),
      blue: numberOr0(round['blueScore']),
    };
  });
}

/**
 * A duel bout's points (call 19): the sum of its closed duels, plus the row's score when it is not
 * a closed duel's. That is the open duel (a whole-Match forfeit mid-duel writes its score there,
 * D5), or a whole-Match forfeit at a break between duels, which wrote its policy's score into the
 * row as a duel of its own (call 24) unless its policy keeps the row as it stood (`keep_current`:
 * the last closed duel's score, summed already). `forfeitPolicy` is the `score_policy` of the
 * bout's live forfeit record, null when it has none; an override is not a forfeit, and its readers
 * pass null for it (call 25). An override never enters the points (call 25): a row it wrote
 * (`end_reason` `'override'`) adds nothing, even while a duel was open, so the open duel's own
 * hits are not counted either, as under a `fixed_loss` forfeit.
 */
export function seriesPoints(row: SeriesBoardRow, forfeitPolicy: string | null): ColourPair {
  const closed = closedRounds(row.rounds_json);
  const sum = { red: 0, blue: 0 };
  for (const duel of closed) {
    sum.red += duel.red;
    sum.blue += duel.blue;
  }
  if (row.end_reason === OVERRIDE) return sum;
  const current = row.current_round ?? 1;
  const currentIsClosed = closed.some((duel) => duel.round === current);
  const rowIsADuel = !currentIsClosed || (forfeitPolicy !== null && forfeitPolicy !== KEEP_CURRENT);
  if (!rowIsADuel) return sum;
  return { red: sum.red + (row.red_score ?? 0), blue: sum.blue + (row.blue_score ?? 0) };
}

/**
 * The points a reader prints for a bout: a duel bout's sum (`seriesPoints`); any other bout's row,
 * so an individual best-of keeps its last round's points (the anti-goal).
 */
export function boutPoints(
  row: SeriesBoardRow,
  duels: boolean,
  forfeitPolicy: string | null,
): ColourPair {
  if (duels) return seriesPoints(row, forfeitPolicy);
  return { red: row.red_score ?? 0, blue: row.blue_score ?? 0 };
}

/** A series' duels won: the round-win columns, as each duel's close derives them (for B10). */
export function duelsWon(row: {
  red_round_wins: number | null;
  blue_round_wins: number | null;
}): ColourPair {
  return { red: row.red_round_wins ?? 0, blue: row.blue_round_wins ?? 0 };
}

/**
 * A bout as a screen holds it (camelCase). `duels`: the bout's copy runs a series of duels; an API
 * of before 6b sends no flag, and its bout prints its scores.
 */
export interface BoardRow {
  redScore: number;
  blueScore: number;
  redRoundWins?: number | null;
  blueRoundWins?: number | null;
  duels?: boolean;
}

/**
 * What a list that is not live prints for a bout (call 37): a duel bout's duels won, any other
 * bout's scores (an individual best-of keeps its last round's, the anti-goal).
 */
export function boardOf(row: BoardRow): ColourPair {
  if (!row.duels) return { red: row.redScore, blue: row.blueScore };
  return { red: row.redRoundWins ?? 0, blue: row.blueRoundWins ?? 0 };
}

/** The duel pill (call 44): the current duel of `total`, and the duels won. */
export interface DuelPillValue {
  current: number;
  total: number;
  red: number;
  blue: number;
}

/** A live surface's board of a bout: the two numbers, the duel pill, the side ahead. */
export interface LiveBoard extends ColourPair {
  pill: DuelPillValue | null;
  leader: 'red' | 'blue' | null;
}

const leaderOf = ({ red, blue }: ColourPair): LiveBoard['leader'] =>
  red > blue ? 'red' : blue > red ? 'blue' : null;

/**
 * What a live surface shows of a bout (call 44): a running or paused duel bout, the running duel's
 * points with the pill "Duel N of M · a–b" (N the current duel, M `duelCount`, the phase's count);
 * any other duel bout, its duels won and no pill. A duel bout's leader is by duels won, never by
 * points. A duel bout whose reader sends no count is read as finished: points with no pill would
 * read as the bout's score. Any other bout: its scores, its leader by points, as before 6b.
 */
export function liveBoardOf(
  row: BoardRow & { status: string; currentRound?: number | null; duelCount?: number | null },
): LiveBoard {
  if (!row.duels) {
    const scores = { red: row.redScore, blue: row.blueScore };
    return { ...scores, pill: null, leader: leaderOf(scores) };
  }
  const won = boardOf(row);
  const total = row.duelCount;
  const live = row.status === 'running' || row.status === 'paused';
  if (!live || total === null || total === undefined) {
    return { ...won, pill: null, leader: leaderOf(won) };
  }
  const pill = { current: row.currentRound ?? 1, total, ...won };
  return { red: row.redScore, blue: row.blueScore, pill, leader: leaderOf(won) };
}
