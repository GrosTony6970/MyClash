/**
 * When the bout page reads "who scored", and the read itself (slice 4 plan, A8; call 15). Outside
 * the `'use client'` part, so the server page calls the same two functions (as `match-row.ts`).
 */

import { apiRequest, failureDetail } from '@myclash/api-client';
import type { BoutScorers } from '@myclash/types/public-team';
import type { ExchangeRow, MatchPenaltyRow, MatchRow, MatchScoreCorrection } from './match-row';

/** A completed bout between two teams: the only bout that shows "who scored", and reads it. */
export function hasScorers(match: Pick<MatchRow, 'status' | 'redTeamId' | 'blueTeamId'>): boolean {
  return match.status === 'completed' && !!match.redTeamId && !!match.blueTeamId;
}

/** How many Exchanges, cards and score corrections the bout's sheet holds now, the voided ones left out. */
export interface LiveSheet {
  exchanges: number;
  cards: number;
  corrections: number;
}

export function liveSheet(
  exchanges: readonly Pick<ExchangeRow, 'voided'>[],
  cards: readonly Pick<MatchPenaltyRow, 'voided'>[],
  corrections: readonly Pick<MatchScoreCorrection, 'voided'>[],
): LiveSheet {
  return {
    exchanges: exchanges.filter((exchange) => !exchange.voided).length,
    cards: cards.filter((card) => !card.voided).length,
    corrections: corrections.filter((row) => !row.voided).length,
  };
}

/**
 * The board of a completed bout between two teams, as one key: "who scored" is read again each
 * time it changes (a void after completion moves it, review pass 2, MINOR 9). On a bout of rounds
 * the score holds the last round only (a series of duels: its last duel's; the sum of its duels is
 * the team page's), and a void in an earlier round rewrites only that round's snapshot (its winner
 * stays, ruling 247), so each closed round's score is in the key too. A void
 * in a round the doubles limit wiped moves no score (it stays 0-0), so the live sheet's counts are
 * in the key as well (closing review 2, M1). A colour swap of a level board moves none of these, and
 * the answer is by colour, so the team on red is in the key too (ruling 1982). Null unless
 * `hasScorers`: then no table, and no read.
 * Its twin is the TV's `scorersKey` (`packages/ui/src/team-show/top-scorer.ts`), which counts every
 * Exchange row where this one reads the closed rounds; change both together.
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
  live: LiveSheet,
): string | null {
  if (!hasScorers(match)) return null;
  const closed = (match.roundsJson ?? []).map((r) => `${r.redScore}-${r.blueScore}`).join(',');
  const { redScore, blueScore, redRoundWins, blueRoundWins } = match;
  return [
    match.redTeamId,
    redScore,
    blueScore,
    redRoundWins,
    blueRoundWins,
    closed,
    live.exchanges,
    live.cards,
    live.corrections,
  ].join(' ');
}

/**
 * Ruling 1302: a bout ended by forfeit (or a black card's forfeit) after hits were scored. Its
 * board holds the forfeit's score, so the bout page says so in one muted line. Only when some
 * round's board, not wiped by the doubles limit, differs from its column plus its cards and its
 * score corrections: the
 * `keep_current` policy keeps the hits' score on the board, and then the line would be untrue. A
 * corrected result (`override`) also writes a board that is not the hits': ruling 1302 does not
 * name it, so no line.
 */
export function endedOnTheForfeitsBoard(
  endReason: string | null,
  answer: Pick<BoutScorers, 'rounds' | 'red' | 'blue'>,
): boolean {
  if (endReason !== 'forfeit' && endReason !== 'black_card') return false;
  return answer.rounds.some(
    (board) =>
      !board.zeroed &&
      (['red', 'blue'] as const).some((side) => {
        const team = answer[side];
        if (!team) return false;
        const hits = team.rows.reduce(
          (sum, row) => sum + (row.byRound.find((r) => r.round === board.round)?.scored ?? 0),
          0,
        );
        const beside = [...team.fromCards, ...team.fromCorrections]
          .filter((entry) => entry.round === board.round)
          .reduce((sum, entry) => sum + entry.points, 0);
        return hits + beside !== board[side];
      }),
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
