/**
 * When the bout page reads "who scored", and the read itself (slice 4 plan, A8; call 15). Outside
 * the `'use client'` part, so the server page calls the same two functions (as `match-row.ts`).
 */

import { apiRequest, failureDetail } from '@myclash/api-client';
import type { BoutScorers } from '@myclash/types/public-team';
import type { MatchRow } from './match-row';

/**
 * The board of a completed bout between two teams, as one key: "who scored" is read again each
 * time it changes (a void after completion moves it, review pass 2, MINOR 9). On a bout of rounds
 * the score holds the last round only, and a void in an earlier round rewrites only that round's
 * snapshot (its winner stays, ruling 247), so each closed round's score is in the key too. Null
 * while the bout is not completed, and on a bout that is not two teams: then no table, and no read.
 */
export function scorersBoard(
  match: Pick<
    MatchRow,
    | 'status'
    | 'redTeamId'
    | 'blueTeamId'
    | 'redScore'
    | 'blueScore'
    | 'redRoundWins'
    | 'blueRoundWins'
    | 'roundsJson'
  >,
): string | null {
  if (match.status !== 'completed' || !match.redTeamId || !match.blueTeamId) return null;
  const closed = (match.roundsJson ?? []).map((r) => `${r.redScore}-${r.blueScore}`).join(',');
  return [match.redScore, match.blueScore, match.redRoundWins, match.blueRoundWins, closed].join(
    ' ',
  );
}

/**
 * `GET matches/:id/team-scorers`. A failed read is no table, and the log says why: never an
 * empty table that looks true. A reload asks again. A 404 is an API older than the route (deploy
 * skew), asked on every render of a completed team bout until it is replaced: a warning, not an
 * error. Any other failure is an error.
 */
export async function readTeamScorers(
  apiUrl: string,
  matchId: string,
  init: Parameters<typeof apiRequest>[2] = {},
): Promise<BoutScorers | null> {
  const result = await apiRequest<BoutScorers>(
    apiUrl,
    `/api/v1/matches/${matchId}/team-scorers`,
    init,
  );
  if (result.ok) return result.data;
  const log = result.kind === 'http' && result.status === 404 ? console.warn : console.error;
  log('[bout-page] the who-scored read failed', {
    matchId,
    why: failureDetail(result) ?? result.kind,
  });
  return null;
}
