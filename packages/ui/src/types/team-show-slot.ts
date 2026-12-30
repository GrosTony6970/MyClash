/**
 * The TV's team lines, as `TVScoreboard` mounts them (slice 4, call 28). Types only: the lines
 * themselves live in the subpath `@myclash/ui/team-show` (`TeamShowLines`), which the root barrel
 * never reaches, and each screen hands them to the board as a prop.
 */
import type * as React from 'react';
import type {
  DisplayMatch,
  ExchangeRow,
  MatchScoreCorrection,
  Penalty,
  ClockEvent,
} from './match-events';
import type { Translator } from './translator';

/** What the board read, as the lines read it. */
export interface TeamShowBoard {
  match: DisplayMatch;
  exchanges: ExchangeRow[];
  penalties: Penalty[];
  corrections: MatchScoreCorrection[];
  clockEvents: ClockEvent[] | undefined;
  clockStatus: 'idle' | 'running' | 'halted' | 'ended';
  /** The clock's active time of the open round. */
  elapsedMs: number;
  /** Blue on the left: the lines that name both sides follow the columns. */
  mirror: boolean;
  /** Each side's name as the board's column says it, its fallback included. */
  names: { red: string; blue: string };
  /** The API the board reads: the verdict's line reads "who scored" there. */
  apiBaseUrl: string;
  t: Translator;
}

/**
 * Where a line goes: a side's corner, under the on-piste line; the centre, under the clock; or
 * under the verdict, once the bout has ended.
 */
export type TeamShowProps = { board: TeamShowBoard } & (
  { slot: 'corner'; color: 'red' | 'blue' } | { slot: 'centre' } | { slot: 'verdict' }
);

/** The team lines' component; null on a screen that draws none (a test). */
export type TeamShow = React.ComponentType<TeamShowProps>;
