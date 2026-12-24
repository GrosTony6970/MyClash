/**
 * When a bout's page reads the bouts between its two fighters (rulings 1740, 1741). Outside the
 * `'use client'` part, so the server page asks the same questions (as `who-scored-read.ts`).
 */
import type { MatchRow } from './match-row';

type Sides = Pick<MatchRow, 'redSideId' | 'blueSideId' | 'redTeamId' | 'blueTeamId'>;
type Result = Pick<MatchRow, 'status' | 'winnerSideId' | 'redScore' | 'blueScore' | 'endReason'>;

/** The two fighters on the board, as one key; null for a team bout and while a side is not known. */
export function pairOf({ redSideId, blueSideId, redTeamId, blueTeamId }: Sides): string | null {
  if (!redSideId || !blueSideId || redTeamId || blueTeamId) return null;
  return `${redSideId} ${blueSideId}`;
}

/**
 * What of this bout changes the answer for its pair: nothing while it is fought, then its result. So
 * a bout in play, whose score moves at every hit, asks for nothing; one that ends, is corrected,
 * reopened or voided does.
 */
export function resultOf(match: Result): string {
  if (match.status !== 'completed') return 'not over';
  return [match.winnerSideId, match.redScore, match.blueScore, match.endReason].join(' ');
}
