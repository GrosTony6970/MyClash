'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import { withTournament } from '@/lib/tournament-choice';

interface PoolRead {
  matches: Array<{ id: string; roundCode: string; status: string; lice_id: string | null }>;
}

/** This many by name: past it, the Pools page is the list. */
const NAMED = 6;
/** A Pool waits for no bout that is one of these. */
const OVER = ['completed', 'voided'];

/** The Pool bouts not over. `readAgain` changes when the bracket is read again. */
function useBoutsLeft(tournamentId: string, readAgain: unknown) {
  const [pools, setPools] = useState<PoolRead[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<PoolRead[]>(
      getPublicApiUrl(),
      `/api/v1/tournaments/${tournamentId}/pools-with-matches`,
      { signal: controller.signal },
    ).then((r) => {
      if (r.ok) setPools(r.data);
    });
    return () => controller.abort();
  }, [tournamentId, readAgain]);
  return pools.flatMap((pool) => pool.matches.filter((bout) => !OVER.includes(bout.status)));
}

/**
 * The Pool bouts the bracket waits for, each a link to its page (UX U8): "the Pools have not finished"
 * named none of them, and the organiser looked for the last one Pool by Pool. A read that fails says
 * nothing more than the line above it.
 */
export function PoolBoutsLeft({
  tournamentId,
  base,
  lices,
  readAgain,
}: {
  tournamentId: string;
  /** `/org/<club>/events/<id>`. */
  base: string;
  lices: ReadonlyArray<{ id: string; name: string }>;
  readAgain: unknown;
}) {
  const { t } = useI18n();
  const left = useBoutsLeft(tournamentId, readAgain);
  if (left.length === 0) return null;
  const pisteOf = (id: string | null) => lices.find((lice) => lice.id === id)?.name;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-secondary">
      <span>{t('organizer.bracket.poolBoutsLeft', { count: left.length })}</span>
      {left.slice(0, NAMED).map((bout) => (
        <Link
          key={bout.id}
          href={`${base}/matches/${bout.id}`}
          className="font-semibold text-accent hover:underline"
        >
          {[bout.roundCode, pisteOf(bout.lice_id)].filter(Boolean).join(' · ')}
        </Link>
      ))}
      {left.length > NAMED && (
        <Link
          href={withTournament(`${base}/pools`, tournamentId)}
          className="font-semibold text-accent hover:underline"
        >
          {t('organizer.bracket.poolBoutsMore', { count: left.length - NAMED })}
        </Link>
      )}
    </p>
  );
}
