import type { ExchangeRow, MatchScoreCorrection, Penalty } from '@myclash/ui';
import type { BoutRows } from './bout-rounds';

/** What a finished bout's page holds of it, beside its sheet. */
type Board = Pick<
  BoutRows,
  | 'currentRound'
  | 'endReason'
  | 'roundsJson'
  | 'redScore'
  | 'blueScore'
  | 'redSideId'
  | 'blueSideId'
> & {
  status: string;
  hiddenFromPublic: boolean;
  winnerSideId: string | null;
  redRoundWins: number;
  blueRoundWins: number;
};

/** What the score of a bout is made of, as its page holds it. */
export interface BoutSheet {
  exchanges: readonly ExchangeRow[];
  penalties: readonly Penalty[];
  corrections: readonly MatchScoreCorrection[];
}

const byId = <Row extends { id: string }>(rows: readonly Row[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : 1));

/**
 * One key for what a finished bout says: its result, its sheet and its format. Two reads of the
 * same bout have one key, whatever their lists: a poll brings new ones each time, and a row of the live
 * channel writes its time in another way than a read does. When it changes, a replay stops.
 */
export function boutKeyOf(
  board: Board,
  { exchanges, penalties, corrections }: BoutSheet,
  format: unknown,
): string {
  return JSON.stringify([
    [board.status, board.hiddenFromPublic, board.endReason, board.winnerSideId],
    [board.redSideId, board.blueSideId, board.redScore, board.blueScore],
    [board.currentRound, board.redRoundWins, board.blueRoundWins, board.roundsJson],
    byId(exchanges).map((one) => [
      [one.id, one.type, one.voided, one.sequence, Date.parse(one.occurredAt), one.clockTimeMs],
      [one.scoringSide, one.scoreDelta, one.defenderDelta, one.round_number],
      one.corrected_exchange_id,
    ]),
    byId(penalties).map((one) => [
      [one.id, one.card, one.voided, one.sequence, Date.parse(one.occurred_at ?? '')],
      [one.registration_id, one.team_id, one.score_delta, one.round_number, one.clock_time_ms],
    ]),
    byId(corrections).map((one) => [
      [one.id, one.points, one.voided, one.sequence, Date.parse(one.occurred_at)],
      [one.registration_id, one.team_id, one.round_number, one.clock_time_ms],
    ]),
    format,
  ]);
}
