'use client';

import { useMemo } from 'react';
import type { TournamentScoringConfig } from '@myclash/types';
import { useI18n } from '@myclash/next-i18n/client';
import { buildUnifiedTimeline, type UnifiedEvent } from '@myclash/ui';
import type { MatchScoringData } from './useMatchScoringData';

interface BoutEventsArgs {
  /** The match's events, read once by `MatchView`. */
  scoring: MatchScoringData;
  redName: string;
  blueName: string;
  /** Each side's key, a Fighter's Registration or a team: the history places its rows by it. */
  redSideId: string | null;
  blueSideId: string | null;
  config: TournamentScoringConfig;
}

/** The bout's one list on the pad: the bottom bar's last entry and both histories read this one. */
export function useBoutEvents(args: BoutEventsArgs): UnifiedEvent[] {
  const { scoring, redName, blueName, redSideId, blueSideId, config } = args;
  const { t } = useI18n();
  const {
    activeExchanges,
    activePenalties,
    activeCorrections,
    activeProtests,
    pendingExchanges,
    pendingPenalties,
    pendingCorrections,
    pendingProtests,
  } = scoring;
  return useMemo(
    () =>
      buildUnifiedTimeline({
        // Server rows and queued rows in one list. `buildUnifiedTimeline`
        // orders on `occurredAt` then `sequence` and numbers the result 1..N,
        // so a queued hit lands where it belongs rather than being appended —
        // and the `#` numbers stay the shared ones every other surface uses.
        exchanges: [...activeExchanges, ...pendingExchanges],
        penalties: [...activePenalties, ...pendingPenalties],
        // The server's and the tablet's, as hits and cards are.
        corrections: [...activeCorrections, ...pendingCorrections],
        protests: [...activeProtests, ...pendingProtests],
        redName,
        blueName,
        redSideId,
        blueSideId,
        t,
        config,
      }),
    [
      activeExchanges,
      activePenalties,
      activeCorrections,
      activeProtests,
      pendingExchanges,
      pendingPenalties,
      pendingCorrections,
      pendingProtests,
      redName,
      blueName,
      redSideId,
      blueSideId,
      t,
      config,
    ],
  );
}
