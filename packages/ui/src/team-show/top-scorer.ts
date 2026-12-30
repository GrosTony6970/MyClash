/**
 * "Who scored" for the TV's verdict (slice 4b, B6; call 15; rulings 1250, 1299, 1302): when the
 * TV reads `GET matches/:id/team-scorers`, and the read itself. The line under the verdict draws
 * the answer's `top` per team (`TeamShowLines`, slot `verdict`).
 *
 * The re-read rule is the bout page's (`scorersBoard`, web-public `match/[matchId]/who-scored-read.ts`,
 * its twin): read once when the bout is completed, and once more each time a completed bout's
 * board changes. Twins, not one owner: where the page reads the closed rounds' snapshots, this key
 * counts every Exchange row, voided ones too: an edit of a hit in an earlier closed round adds a row
 * where the page sees the round's snapshot move. A refresh of an unchanged board reads nothing.
 */
import { useEffect, useRef, useState } from 'react';
import type { BoutScorers } from '@myclash/types/public-team';
import type { TeamShowBoard } from '../types/team-show-slot';
import { bothTeams } from './bout';

const liveCount = (rows: readonly { voided: boolean }[]) =>
  rows.filter((row) => !row.voided).length;

/**
 * The board of a completed bout between two teams, as one key: the bout, the team on red (a colour
 * swap of a level board moves nothing else, ruling 1982), its two scores, the rounds won, the live
 * Exchanges, cards and score corrections (a void moves them, also in a round the doubles limit left 0-0) and every
 * Exchange row (an edit adds one). Null otherwise: no read, no line.
 */
export function scorersKey({
  match,
  exchanges,
  penalties,
  corrections,
}: Pick<TeamShowBoard, 'match' | 'exchanges' | 'penalties' | 'corrections'>): string | null {
  if (match.status !== 'completed' || !bothTeams(match)) return null;
  return [
    match.id,
    match.redSideId,
    match.redScore,
    match.blueScore,
    match.redRoundWins ?? 0,
    match.blueRoundWins ?? 0,
    liveCount(exchanges),
    exchanges.length,
    liveCount(penalties),
    liveCount(corrections),
  ].join(' ');
}

/**
 * `GET matches/:id/team-scorers`, with the login, as the board's own reads (`live-match-read.ts`:
 * plain `fetch`, no workspace client in this package). A failed read is no line, logged once per
 * read; a 404 is an API older than the route (deploy skew), a warning.
 */
export async function readTopScorers(
  apiBaseUrl: string,
  matchId: string,
): Promise<BoutScorers | null> {
  const url = `${apiBaseUrl}/api/v1/matches/${matchId}/team-scorers`;
  try {
    const res = await fetch(url, { cache: 'no-store', credentials: 'include' });
    if (res.ok) return (await res.json()) as BoutScorers;
    const log = res.status === 404 ? console.warn : console.error;
    log('[tv] the top-scorer read failed', { matchId, status: res.status });
  } catch (err) {
    console.error('[tv] the top-scorer read failed', {
      matchId,
      why: err instanceof Error ? err.message : String(err),
    });
  }
  return null;
}

/**
 * The answer for the board's key, read once per key; null while there is no key (a bout running,
 * reopened, or of Fighters), while the first read of its key is out, or when it failed. A bout
 * reopened and completed again with the same board has the same key: the earlier answer shows
 * while the new read is out (the same board, so the same words). The race: a void lands while the
 * completion's read is out; only the answer for the key on screen is kept.
 */
export function useTopScorers(board: TeamShowBoard): BoutScorers | null {
  const key = scorersKey(board);
  const { apiBaseUrl } = board;
  const matchId = board.match.id;
  // The key last asked for; reset while there is none, so a bout completed again is read again.
  const asked = useRef<string | null>(null);
  const [shown, setShown] = useState<{ key: string | null; answer: BoutScorers | null }>({
    key: null,
    answer: null,
  });

  useEffect(() => {
    if (key === null) {
      asked.current = null;
      return;
    }
    if (asked.current === key) return;
    asked.current = key;
    void readTopScorers(apiBaseUrl, matchId).then((answer) => {
      if (asked.current === key) setShown({ key, answer });
    });
  }, [apiBaseUrl, matchId, key]);

  return key !== null && shown.key === key ? shown.answer : null;
}
