/**
 * What the TV's team lines read of a bout: its display payload, and the rows of its open round.
 * Pure.
 */
import { runsRounds } from '@myclash/types';
import type { BoutTeam, BoutTeamAnswer } from '@myclash/types/lineups';
import { tvPlanOf } from '../tv-plan';
import type {
  ClockEvent,
  DisplayMatch,
  ExchangeRow,
  MatchScoreCorrection,
  Penalty,
} from '../types/match-events';

/** The display payload's keys the team lines read. */
export type TvBout = Pick<
  DisplayMatch,
  | 'matchFormat'
  | 'phaseType'
  | 'matchNumberLabel'
  | 'currentRound'
  | 'bestOf'
  | 'redSideId'
  | 'blueSideId'
  | 'redTeam'
  | 'blueTeam'
  | 'lineups'
  | 'orders'
  | 'awaitingRoundAdvance'
  | 'roundsJson'
>;

export type TvColor = 'red' | 'blue';

/** The rows the TV reads beside the payload: the clock's, and what the score is made of. */
export interface TvRows {
  events: readonly ClockEvent[];
  exchanges: readonly ExchangeRow[];
  cards: readonly Penalty[];
  corrections: readonly MatchScoreCorrection[];
}

/** The open round, from 1. */
export const roundOf = (bout: TvBout): number => bout.currentRound ?? 1;

/** The bout runs rounds: a best-of above 1, or a series of duels, even of one (its plan). */
export const roundsRunOf = (bout: TvBout): boolean => runsRounds(tvPlanOf(bout));

/**
 * The live rows of the open round, as the board counts them (`buildBoutFlow`'s filter): a bout of
 * one round keeps every row, `round_number` unread.
 */
export function inOpenRound<R extends ExchangeRow | Penalty | MatchScoreCorrection>(
  bout: TvBout,
  rows: readonly R[],
): R[] {
  const many = roundsRunOf(bout);
  return rows.filter((row) => !row.voided && (!many || (row.round_number ?? 1) === roundOf(bout)));
}

/** A side's team with its roster; null for no team, a roster not read, or one not known. */
export function teamOf(bout: TvBout, color: TvColor): BoutTeam | null {
  const team: BoutTeamAnswer | undefined = color === 'red' ? bout.redTeam : bout.blueTeam;
  return team && team !== 'unknown' ? team : null;
}

/** A side's team id: the side's key on a team side. */
export const teamIdOf = (bout: TvBout, color: TvColor): string | null =>
  color === 'red' ? bout.redSideId : bout.blueSideId;

/** Both sides are teams (a roster not read is a team too); an API of before slice 4 says nothing. */
export const bothTeams = (bout: TvBout): boolean =>
  bout.redTeam != null && bout.blueTeam != null && !!bout.redSideId && !!bout.blueSideId;
