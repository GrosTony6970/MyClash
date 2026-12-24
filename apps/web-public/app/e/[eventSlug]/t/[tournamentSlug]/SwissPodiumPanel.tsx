'use client';

/**
 * The podium for a tournament that Swiss decides on its own.
 *
 * `derivePodium` reads bracket slots, and a Swiss phase has none — so a
 * Swiss-only tournament would show no medals anywhere public even after the
 * organiser finalised it. The top three of the ranked standings ARE the podium
 * there; the same three names the placement service writes to the league.
 *
 * Only rendered once the phase is settled (finalised, or every round complete),
 * because a podium shown mid-phase is a leaderboard pretending to be a result.
 */

import { useEffect, useState } from 'react';
import { MedalPodium, type PodiumData } from '@myclash/ui';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/me/ReadFailed';
import { useI18n } from '@myclash/next-i18n/client';
import type { SwissStandingsWireRow } from '@myclash/types/pool-standings';
import { podiumLabels } from './podium-labels';

function podiumOf(rows: SwissStandingsWireRow[]): PodiumData {
  const at = (index: number) => (rows[index] ? { fighterName: rows[index].displayName } : null);
  return { gold: at(0), silver: at(1), bronze: at(2), fourth: at(3) };
}

function useSwissPodium(tournamentId: string) {
  // Undefined until a read lands; null when the standings hold nobody yet.
  const [podium, setPodium] = useState<PodiumData | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`${getPublicApiUrl()}/api/v1/tournaments/${tournamentId}/swiss-standings`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        setFailed(!data);
        const rows = (data as { rows?: SwissStandingsWireRow[] } | null)?.rows ?? [];
        if (data) setPodium(rows.length > 0 ? podiumOf(rows) : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [tournamentId, asked]);
  return { podium, failed, retry: () => setAsked((n) => n + 1) };
}

export function SwissPodiumPanel({ tournamentId }: { tournamentId: string }) {
  const { t } = useI18n();
  const { podium, failed, retry } = useSwissPodium(tournamentId);

  if (failed) {
    return <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={retry} />;
  }

  if (podium === undefined) {
    return <p className="text-sm italic text-muted">{t('publicApp.tournament.loading')}</p>;
  }
  if (!podium) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
        {t('publicApp.tournament.swiss.podiumPending')}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-4 shadow-sm">
      <MedalPodium podium={podium} showBronze={Boolean(podium.bronze)} labels={podiumLabels(t)} />
    </div>
  );
}
