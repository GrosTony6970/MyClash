/**
 * The bouts between two Fighters, as the public reads them (`GET matches/:id/head-to-head` and
 * `GET fighters/:slug/versus/:otherSlug`; rulings 1740, 1741). Types only, on a subpath: it ships to
 * no page through the package root.
 *
 * "A" is the red Fighter when the answer is asked by a bout, and the first slug when it is asked by
 * two Fighters. No id of a profile or of an entry is here.
 */

/** A bout's result: a win for one of the two, a draw, or a loss for both at the doubles limit. */
export type HeadToHeadResult = 'a' | 'b' | 'draw' | 'double_loss';

export interface HeadToHeadLine {
  matchId: string;
  eventSlug: string;
  eventName: string;
  /** The Event's first day, a plain day (`2026-03-14`). */
  eventDate: string;
  tournamentName: string;
  weapon: string | null;
  /** False for a forfeit given before the bout started (ruling 1740): listed, not counted. */
  fought: boolean;
  /** A bout of an Event that feeds no statistic, a CLUB one (ruling 1741): listed, not counted. */
  club: boolean;
  /** Null on a line that was not fought: a forfeit's score is written by a rule, not by hits. */
  scoreA: number | null;
  scoreB: number | null;
  result: HeadToHeadResult;
}

/** What is counted: the lines that were fought, in an open Event. */
export interface HeadToHeadCount {
  meetings: number;
  winsA: number;
  winsB: number;
  draws: number;
  doubleLosses: number;
}

export interface HeadToHeadShown {
  shown: true;
  nameA: string;
  nameB: string;
  count: HeadToHeadCount;
  /** Newest first. Empty when the two never met. */
  lines: HeadToHeadLine[];
}

/** `shown: false` is "nothing to show": a team side, an empty side, or a page the public has not. */
export type HeadToHead = { shown: false } | HeadToHeadShown;
