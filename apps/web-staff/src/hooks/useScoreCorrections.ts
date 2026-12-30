'use client';

import { useEffect, useState } from 'react';
import type { MatchScoreCorrection } from '@myclash/ui';
import { listAfterRead, readBoutList, type ShownList } from '../lib/bout-list-read';

const NO_ROWS: MatchScoreCorrection[] = [];

/**
 * The bout's score corrections, as the server lists them: the mirror of `useProtests`. Its one
 * reader is `useMatchScoringData` (`scoring-data-single-reader.test.ts`).
 */
export function useScoreCorrections(
  apiUrl: string,
  matchId: string | null | undefined,
  refreshKey: number,
): { active: MatchScoreCorrection[]; unread: boolean } {
  const [list, setList] = useState<ShownList<MatchScoreCorrection> | null>(null);
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    if (!matchId) return;
    const controller = new AbortController();
    void readBoutList<MatchScoreCorrection>(
      apiUrl,
      matchId,
      'score-corrections',
      controller.signal,
    ).then((read) => {
      if (controller.signal.aborted) return;
      setRefused(read.kind === 'failed');
      setList((now) => listAfterRead(now, matchId, read));
    });
    return () => controller.abort();
  }, [apiUrl, matchId, refreshKey]);

  const rows = list?.rows ?? NO_ROWS;
  return {
    active: rows.filter((row) => !row.voided),
    unread: refused && list?.matchId !== matchId,
  };
}
