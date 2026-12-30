'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import { boutKeyOf, type BoutSheet } from '@/lib/replay/bout-key';
import { isPublicResult } from '@/lib/replay/bout-rounds';
import type { Shown } from '@/lib/replay/use-replay';
import { summaryPlanOf, type MatchRow, type MatchSummary } from './match-row';

/** The replay of this page's bout, for each part that draws a score. */
export interface PageReplay {
  /** The step to draw, or null for the bout's own result. */
  shown: Shown | null;
  /**
   * The sentence under the line is not said aloud: while it plays, and in the paint that brings the result
   * back, whose words are said by the late part.
   */
  quiet: boolean;
  /** What the bout is (`boutKeyOf`); null when it has no replay: it is not over, or not public. */
  contentKey: string | null;
  onShow: (shown: Shown | null) => void;
}

/**
 * Which step of its replay the page draws. The clock is in the late part (`finished-bout.tsx`), which hands
 * each step over in the press or the timer that brings it.
 *
 * The race: a hit is corrected, or the bout is reopened or hidden, while it plays. The step belongs to the
 * bout that was played, so it is dropped in the same render that brings the new one: no paint shows the
 * score of a replay on a bout that is live. A bout that is finished again starts from its result.
 */
export function useShownStep(
  match: MatchRow,
  { exchanges, penalties, corrections }: BoutSheet,
  summary: MatchSummary,
): PageReplay {
  const contentKey = useMemo(
    () =>
      isPublicResult(match)
        ? boutKeyOf(match, { exchanges, penalties, corrections }, [
            summary.matchFormat,
            summaryPlanOf(summary),
          ])
        : null,
    [match, exchanges, penalties, corrections, summary],
  );
  const [played, setPlayed] = useState<{ contentKey: string | null; shown: Shown } | null>(null);
  const stale = played !== null && played.contentKey !== contentKey;
  if (stale) setPlayed(null);
  const shown = stale ? null : (played?.shown ?? null);
  // One paint behind: a replay that is over is still here in the paint that ends it.
  const before = useDeferredValue(shown);
  return {
    shown,
    quiet: shown ? shown.playing : before !== null,
    contentKey,
    onShow: (shown) => setPlayed(shown && { contentKey, shown }),
  };
}
