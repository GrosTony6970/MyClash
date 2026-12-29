'use client';

/**
 * The final ranking's data for one Tournament: the final places as the API makes them
 * (GET /tournaments/:id/final-ranking, the same list as the public page, the League and the
 * careers), and the bracket for the names of its rounds (GET /tournaments/:id/bracket). Kept live by
 * the channel of the phase whose bouts change the places (the bracket's, else the Swiss phase's,
 * else the last pool round's) and the re-read beside it.
 */

import { useEffect, useState } from 'react';
import type { FinalRankingAnswer } from '@myclash/types';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';

export interface BracketResponse {
  phaseId?: string;
  phaseType?: string;
  /** The slots as the bracket read declares them: their rounds name the round of a loss. */
  slots: TournamentBracketSlotWire[];
}

const apiUrl = getPublicApiUrl();

/** A Tournament's final places and bracket, or why either could not be read. */
async function readRanking(
  tournamentId: string,
  signal: AbortSignal,
): Promise<
  { bracket: BracketResponse | null; ranking: FinalRankingAnswer } | { failure: ApiFailure }
> {
  const [bracketResult, rankingResult] = await Promise.all([
    apiRequest<BracketResponse | null>(apiUrl, `/api/v1/tournaments/${tournamentId}/bracket`, {
      signal,
    }),
    apiRequest<FinalRankingAnswer>(apiUrl, `/api/v1/tournaments/${tournamentId}/final-ranking`, {
      signal,
    }),
  ]);
  if (!bracketResult.ok) return { failure: bracketResult };
  if (!rankingResult.ok) return { failure: rankingResult };
  const bracket = bracketResult.data;
  return {
    bracket: bracket && Array.isArray(bracket.slots) ? bracket : null,
    ranking: rankingResult.data,
  };
}

/** A filter that matches no bout, for the moment before the places are read. */
const NO_PHASE = '00000000-0000-0000-0000-000000000000';

interface FinalRankingData {
  bracket: BracketResponse | null;
  ranking: FinalRankingAnswer | null;
  loading: boolean;
  error: string | null;
  reread: () => void;
}

/**
 * A newly chosen Tournament starts empty and "Loading…". A re-read of the same
 * one does neither: the ranking is re-read every 30 s (ruling 110a), and a
 * re-read must not unmount the table, or blank it on a blip. `error` is why the last read failed.
 */
export function useFinalRankingData(selectedTournament: string): FinalRankingData {
  const { t } = useI18n();
  const [bracket, setBracket] = useState<BracketResponse | null>(null);
  const [ranking, setRanking] = useState<FinalRankingAnswer | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset the panel when the Tournament changes
    setLoading(true);
    setBracket(null);
    setRanking(null);
  }, [selectedTournament]);

  useEffect(() => {
    if (!selectedTournament) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear loading flag when no tournament is selected
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void readRanking(selectedTournament, controller.signal).then((read) => {
      // Aborted: the read that took its place says when the loading ends.
      if (controller.signal.aborted) return;
      setLoading(false);
      const failed = 'failure' in read;
      setError(
        failed ? failureMessage(read.failure, t, t('organizer.finalRanking.loadFailed')) : null,
      );
      // A failed read keeps what is on screen.
      if (failed) return;
      setBracket(read.bracket);
      setRanking(read.ranking);
    });
    return () => controller.abort();
  }, [selectedTournament, refreshKey, t]);

  // Live-refresh on the bouts that change the places: a finished bout can decide them.
  const livePhaseId = ranking?.livePhaseId ?? null;
  useRealtimeWithFallback({
    channelName: livePhaseId ? `finalranking-${livePhaseId}` : 'finalranking-idle',
    table: 'matches',
    filter: `phase_id=eq.${livePhaseId ?? NO_PHASE}`,
    event: '*',
    onEvent: () => setRefreshKey((k) => k + 1),
    onFallbackPoll: () => setRefreshKey((k) => k + 1),
  });
  return { bracket, ranking, loading, error, reread: () => setRefreshKey((k) => k + 1) };
}
