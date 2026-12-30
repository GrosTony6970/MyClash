/**
 * The board of a bout fought as a series of duels (slice 6 plan, D6; calls 19, 24, 25), as the
 * API reads it from its row: the Pool standings and the team page in 6a, the lists' round wins in
 * B10. On a subpath the types root never reaches, and no screen imports it: what a screen prints
 * (`boardOf`, `liveBoardOf`) is `@myclash/types/screen-board`'s, which ships to every page; this
 * module is the server's, and `packages/ui`'s build scan keeps its root off it. Nothing here is
 * stored (hard rule 1): a duel's score is its round's, snapshot in `rounds_json` when it closed,
 * and the Match's points are summed at read.
 */
import type { ColourPair } from './screen-board';

/** The columns of a `matches` row these read. `rounds_json` and `current_round` are a series'. */
export interface SeriesBoardRow {
  red_score: number | null;
  blue_score: number | null;
  current_round?: number | null;
  rounds_json?: unknown;
  /** `matches.end_reason`: `'override'` marks a row that holds a result override's score. */
  end_reason?: string | null;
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
 * hits are not counted either, as under a `fixed_loss` forfeit. But a winner decision states no
 * score (ruling 2055): its readers pass `keep_current`, and the open duel counts as it stood.
 */
export function seriesPoints(row: SeriesBoardRow, forfeitPolicy: string | null): ColourPair {
  const closed = closedRounds(row.rounds_json);
  const sum = { red: 0, blue: 0 };
  for (const duel of closed) {
    sum.red += duel.red;
    sum.blue += duel.blue;
  }
  if (row.end_reason === OVERRIDE && forfeitPolicy !== KEEP_CURRENT) return sum;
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
