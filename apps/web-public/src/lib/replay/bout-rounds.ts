/**
 * The rounds of a bout, each with its line (ruling 1967): what the buttons of the rounds, the replay
 * and the picture of a finished bout read. A duel is a round here, as everywhere.
 *
 * A round is what the page's own rows say: its closed snapshot, or the round the bout stands on. The
 * line is the shared builder's, so nothing here scores. Pure: plain rows in, no React, nothing of `app/`.
 */
import { buildBoutFlow, roundEndReason } from '@myclash/ui';
import type { BoutFlowSeries, BuildBoutFlowArgs } from '@myclash/ui';

/** A closed round (snapshot from `matches.rounds_json`), as the API's `ClosedRound` writes it. */
export interface RoundSnapshot {
  round: number;
  redScore: number;
  blueScore: number;
  winnerColor: 'red' | 'blue' | null;
  endReason:
    | 'first_to_points'
    | 'max_doubles'
    | 'max_doubles_draw'
    | 'max_doubles_result_stands'
    | 'time_limit'
    | 'venue_limit'
    | 'team_out'
    | 'duel_lost'
    | null;
}

/** A bout as its page holds it: the rows of the line, each hit in its place, and the board. */
export interface BoutRows extends Omit<
  BuildBoutFlowArgs,
  'currentRound' | 'endReason' | 'clockEvents'
> {
  currentRound: number;
  /** Why the BOUT ended. In a series it is not always why its last round did. */
  endReason: string | null;
  roundsJson: readonly RoundSnapshot[] | null;
  /** The board of the current round (`matches.red_score`), never the rounds won. */
  redScore: number;
  blueScore: number;
}

export interface FoughtRound {
  round: number;
  /** Null: the round that is open, or a bout of one round. */
  closed: RoundSnapshot | null;
  series: BoutFlowSeries;
  /** The line ends on the round's score: its snapshot's, and the board's for the current round. */
  endsRight: boolean;
  /** The rounds won once it is over. */
  winsAfter: { red: number; blue: number };
}

/**
 * Over, and open to the public: a live bout's score never goes back, for anybody (1956). Here, and not
 * beside the steps: the page itself asks, before it loads the part that plays.
 */
export const isPublicResult = (bout: { status: string; hiddenFromPublic: boolean }): boolean =>
  bout.status === 'completed' && !bout.hiddenFromPublic;

/** The line of one round. The bout's own end speaks of the round it stands on, and of no other. */
function lineOf(rows: BoutRows, round: number): BoutFlowSeries {
  const boutEnd = round === rows.currentRound ? rows.endReason : null;
  const endReason = roundEndReason(rows.roundsJson, round, boutEnd);
  return buildBoutFlow({ ...rows, currentRound: round, endReason });
}

/** The line of the round the bout stands on: all that the page of a live bout draws. */
export const currentLine = (rows: BoutRows): BoutFlowSeries => lineOf(rows, rows.currentRound);

/** The union, by number, of the closed rounds and the current one: a deciding round is in both. */
export function foughtRounds(rows: BoutRows): FoughtRound[] {
  const snapshots = rows.roundsRun ? (rows.roundsJson ?? []) : [];
  const numbers = new Set([...snapshots.map(({ round }) => round), rows.currentRound]);
  const wins = { red: 0, blue: 0 };
  return [...numbers]
    .sort((a, b) => a - b)
    .map((round) => {
      const closed = snapshots.find((one) => one.round === round) ?? null;
      if (closed?.winnerColor) wins[closed.winnerColor] += 1;
      const series = lineOf(rows, round);
      const end = series.points.at(-1)!;
      const boards = [closed, round === rows.currentRound ? rows : null];
      return {
        round,
        closed,
        series,
        endsRight: boards.every(
          (board) => !board || (board.redScore === end.red && board.blueScore === end.blue),
        ),
        winsAfter: { ...wins },
      };
    });
}
