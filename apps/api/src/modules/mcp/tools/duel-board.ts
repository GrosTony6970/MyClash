import { liveBoardOf, type BoardRow, type ColourPair } from '@myclash/types/screen-board';

/** A bout fought as a series of duels, as the assistant says it (slice 6, call 44). */
export interface McpDuels<Pair> {
  /** The duels each side won. */
  won: Pair;
  /** While the bout runs: the duel on the piste, of the phase's count. Null once it is over. */
  running: { duel: number; of: number } | null;
}

/**
 * A bout's score as the app's screens show it, from their one owner (`liveBoardOf`): a duel bout
 * that runs gives the running duel's points and which duel it is; any other duel bout gives its
 * duels won, never its last duel's points. A bout of no duels gives its scores, as before slice 6,
 * and no `duels`.
 */
export function mcpBoardOf(
  row: BoardRow & { status: string; currentRound: number | null; duelCount: number | null },
): { score: ColourPair; duels: McpDuels<ColourPair> | null } {
  const board = liveBoardOf(row);
  const score = { red: board.red, blue: board.blue };
  if (!row.duels) return { score, duels: null };
  const { pill } = board;
  return {
    score,
    duels: pill
      ? { won: { red: pill.red, blue: pill.blue }, running: { duel: pill.current, of: pill.total } }
      : { won: score, running: null },
  };
}
