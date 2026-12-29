'use client';

/**
 * The podium for a tournament that Swiss decides on its own.
 *
 * `derivePodium` reads bracket slots, and a Swiss phase has none. The first four places of the final
 * ranking ARE the podium there: the same answer as the Final ranking tab, the League and the careers.
 * Read from the standings by row, it crowned the first name of two Fighters exactly level while that
 * tab said that it waits for the organiser. Fighters who share a place share its step.
 *
 * Only rendered once the phase is settled (finalised, or every round complete),
 * because a podium shown mid-phase is a leaderboard pretending to be a result.
 */

import { fetchRenewingLogin } from '@myclash/api-client';
import { useEffect, useState } from 'react';
import { MedalPodium, type PodiumData } from '@myclash/ui';
import type { FinalRankingAnswer } from '@myclash/types';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/me/ReadFailed';
import { useI18n } from '@myclash/next-i18n/client';
import { podiumLabels } from './podium-labels';

function podiumOf(entries: FinalRankingAnswer['entries']): PodiumData {
  const at = (place: number) => {
    const names = entries.filter((entry) => entry.place === place).map((e) => e.fighterName);
    return names.length > 0 ? { fighterName: names.join(' · ') } : null;
  };
  return { gold: at(1), silver: at(2), bronze: at(3), fourth: at(4) };
}

function useFinalRanking(tournamentId: string) {
  // Undefined until a read lands.
  const [answer, setAnswer] = useState<FinalRankingAnswer | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetchRenewingLogin(
      getPublicApiUrl(),
      `/api/v1/tournaments/${tournamentId}/final-ranking`,
      {
        cache: 'no-store',
        credentials: 'include',
        signal: controller.signal,
      },
    )
      .then((res) => (res.ok ? (res.json() as Promise<FinalRankingAnswer>) : null))
      .then((data) => {
        setFailed(!data);
        if (data) setAnswer(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [tournamentId, asked]);
  return { answer, failed, retry: () => setAsked((n) => n + 1) };
}

export function SwissPodiumPanel({ tournamentId }: { tournamentId: string }) {
  const { t } = useI18n();
  const { answer, failed, retry } = useFinalRanking(tournamentId);

  if (failed) {
    return <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={retry} />;
  }

  if (answer === undefined) {
    return <p className="text-sm italic text-muted">{t('publicApp.tournament.loading')}</p>;
  }
  if (!answer.decided || answer.entries.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
        {answer.waitsForOrganiser
          ? t('publicApp.tournament.finalRankingWaits')
          : t('publicApp.tournament.swiss.podiumPending')}
      </div>
    );
  }

  const podium = podiumOf(answer.entries);
  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
      <MedalPodium podium={podium} showBronze={Boolean(podium.bronze)} labels={podiumLabels(t)} />
    </div>
  );
}
