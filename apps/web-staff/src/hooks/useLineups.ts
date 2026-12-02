'use client';

import { useEffect, useState } from 'react';
import type { LineupRow } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import { readBoutList } from '../lib/bout-list-read';
import { keepList } from '../offline/kept-bout';
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';

const NO_ROWS: UnionRow[] = [];

/**
 * The rows the screen shows after one read (slice 2b, call 3): the kept list merged with the
 * answer, and the bout's queued changes of fighter, in one read (`readLineupUnion`). Never the raw
 * answer: it has no `tappedAt`, misses a sent row's answer until the next read, and a read asked
 * before a send can land after it. Whatever the read met (a 503 too) the kept list is shown, so a
 * void the pad's Reset wrote (ruling 1203) is never covered by an older list.
 *
 * A bout with no team asks nothing and shows no row. `askServer` false reads the tablet alone.
 */
export async function lineupsAfter(read: {
  apiUrl: string;
  matchId: string;
  teamBout: boolean;
  askServer: boolean;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}): Promise<UnionRow[]> {
  const { apiUrl, matchId, signal, fetchFn } = read;
  if (!read.teamBout) return NO_ROWS;
  if (read.askServer) {
    const answer = await readBoutList<LineupRow>(apiUrl, matchId, 'lineups', signal, fetchFn);
    // Awaited, so the union below holds it. A store that refuses the write shows what it holds.
    if (answer.kind === 'server') {
      await keepList(matchId, 'lineups', answer.rows).catch((err: unknown) => {
        console.error('[pad] the line-up list could not be kept on the tablet', err);
      });
    }
  }
  return readLineupUnion(matchId);
}

/** A store that cannot read who is on: the line stays as it was, and says so (as `askThen`). */
const reportUnread = (err: unknown) => {
  console.error('[pad] who is on could not be read on the tablet', err);
};

/**
 * Who is on in the bout, as the tablet knows it: the rows `onPisteOf` and `nextTurnOf` read.
 *
 * Its one reader is `useMatchScoringData` (`scoring-data-single-reader.test.ts`): a second caller
 * would add a request to every scored hit. A team bout makes six requests per hit, this one with
 * the five of before; a bout with no team stays at five.
 *
 * Re-reads on two triggers: `refreshKey` (the server, then the tablet), and the engine's
 * `pendingCount` (the tablet alone): a sent row's answer is filed in the kept list as it leaves the
 * queue, and the screen names the new Fighter before the next read. Each read shows the union as
 * it was when its own Dexie read ran; the later read starts later, and its answer lands last.
 */
export function useLineups(
  apiUrl: string,
  matchId: string,
  teams: Pick<MatchInfo, 'redTeamId' | 'blueTeamId'>,
  refreshKey: number,
  pendingCount: number,
): UnionRow[] {
  const [shown, setShown] = useState<{ matchId: string; rows: UnionRow[] } | null>(null);
  const teamBout = Boolean(teams.redTeamId || teams.blueTeamId);

  // A bout with no team runs neither effect: its screen is not drawn again for this hook.
  useEffect(() => {
    if (!teamBout) return;
    const controller = new AbortController();
    const read = { apiUrl, matchId, teamBout, askServer: true, signal: controller.signal };
    void lineupsAfter(read)
      .then((rows) => {
        if (!controller.signal.aborted) setShown({ matchId, rows });
      })
      .catch(reportUnread);
    return () => controller.abort();
  }, [apiUrl, matchId, teamBout, refreshKey]);

  useEffect(() => {
    if (!teamBout) return;
    let cancelled = false;
    void lineupsAfter({ apiUrl, matchId, teamBout, askServer: false })
      .then((rows) => {
        if (!cancelled) setShown({ matchId, rows });
      })
      .catch(reportUnread);
    return () => {
      cancelled = true;
    };
  }, [apiUrl, matchId, teamBout, pendingCount]);

  return shown?.matchId === matchId ? shown.rows : NO_ROWS;
}
