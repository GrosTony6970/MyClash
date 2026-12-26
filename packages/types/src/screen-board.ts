/**
 * What a screen prints of a bout's board (slice 6 plan, calls 37 and 44): a list's two numbers
 * (`boardOf`) and a live surface's numbers, duel pill and leader (`liveBoardOf`). One owner for
 * every screen: the hall TV's board (B8), the public bout page, the lists (B10). On its own
 * subpath, apart from `series-board` (the API's sums): the types root never reaches it, but
 * `@myclash/ui`'s root does (the TV's board, call 44), so it ships to every page of every app:
 * keep it small, and keep the server's code out of it. Nothing here is stored (hard rule 1).
 */
import { isLiveStatus } from './match-status';

/** One number per colour: points, or duels won. */
export interface ColourPair {
  red: number;
  blue: number;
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
 * What an API list row of a bout carries for its board (calls 36, 44; the API's `listBoardOf`):
 * the round-win columns (a duel bout's duels won), whether the bout's own copy runs a series of
 * duels, its current round, and its phase's count of duels (null on a bout of no duels). The score
 * fields stay the row's. Types only: nothing here ships.
 */
export interface ListBoard {
  redRoundWins: number;
  blueRoundWins: number;
  duels: boolean;
  currentRound: number;
  duelCount: number | null;
}

/**
 * What a list that is not live prints for a bout (call 37): a duel bout's duels won, any other
 * bout's scores (an individual best-of keeps its last round's, the anti-goal).
 */
export function boardOf(row: BoardRow): ColourPair {
  if (!row.duels) return { red: row.redScore, blue: row.blueScore };
  return { red: row.redRoundWins ?? 0, blue: row.blueRoundWins ?? 0 };
}

/**
 * A list's board of a bout whose scores may not be known (a bracket slot with no bout, a read that
 * holds none): null then, so the screen prints its dash; else `boardOf`. The one owner of "unknown
 * → dash" for the bracket card, the public Pool list and the referee page.
 */
export function knownBoardOf(
  row: Omit<BoardRow, 'redScore' | 'blueScore'> & {
    redScore: number | null;
    blueScore: number | null;
  },
): ColourPair | null {
  const { redScore, blueScore } = row;
  if (redScore === null || blueScore === null) return null;
  return boardOf({ ...row, redScore, blueScore });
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

/**
 * What the two numbers of a live board count: the bout, and its duel while a duel bout runs. A
 * number ticks only while this stays the same (`ScoreNumeral`, ruling 1814).
 */
export const scoreIdentityOf = (boutId: string, board: Pick<LiveBoard, 'pill'>): string =>
  `${boutId}:${board.pill?.current ?? ''}`;

const leaderOf = ({ red, blue }: ColourPair): LiveBoard['leader'] =>
  red > blue ? 'red' : blue > red ? 'blue' : null;

/**
 * What a live surface shows of a bout (call 44): a running or paused duel bout, the running duel's
 * points with the pill "Duel N of M · a–b" (N the current duel, M `duelCount`, the phase's count);
 * any other duel bout, its duels won and no pill. A duel bout's leader is by duels won, never by
 * points. `currentRound` and `duelCount` are required, so a reader cannot forget them; a reader
 * that has no count passes null (an old API's payload may hold none), and its duel bout is read as
 * finished: points with no pill would read as the bout's score. Any other bout: its scores, its
 * leader by points, as before 6b.
 */
export function liveBoardOf(
  row: BoardRow & { status: string; currentRound: number | null; duelCount: number | null },
): LiveBoard {
  if (!row.duels) {
    const scores = { red: row.redScore, blue: row.blueScore };
    return { ...scores, pill: null, leader: leaderOf(scores) };
  }
  const won = boardOf(row);
  const total = row.duelCount;
  // `undefined` too: a payload of an API of before 6b holds no count, whatever its type says.
  if (!isLiveStatus(row.status) || total === null || total === undefined) {
    return { ...won, pill: null, leader: leaderOf(won) };
  }
  const pill = { current: row.currentRound ?? 1, total, ...won };
  return { red: row.redScore, blue: row.blueScore, pill, leader: leaderOf(won) };
}
