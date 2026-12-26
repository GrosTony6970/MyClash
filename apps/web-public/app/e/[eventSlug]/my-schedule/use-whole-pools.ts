'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { ScheduleMatch } from '@/components/me/types';
import { SCHEDULE_READ_LIMIT_MS } from '@/components/me/watch-schedule';
import { getPublicApiUrl } from '@/lib/api-url';
import type { PoolMatch, PublicPools } from '../t/[tournamentSlug]/PoolMatchesView';

/** A bout of one of the Fighter's Pools that is not theirs. */
export interface PoolBout extends PoolMatch {
  tournamentName: string | null;
  sideColors: PublicPools['sideColors'];
}

/** The Tournaments whose Pools "Show all" reads: those the Fighter has a Pool bout in, by address. */
export function poolTournaments(matches: readonly ScheduleMatch[]): string[] {
  const slugs = matches.flatMap((m) => (m.poolId && m.tournamentSlug ? [m.tournamentSlug] : []));
  return [...new Set(slugs)].sort();
}

/** The bouts of the Fighter's own Pools, less their own, which the page has already, and the voided. */
export function othersInPools(
  answers: readonly PublicPools[],
  matches: readonly ScheduleMatch[],
): PoolBout[] {
  const own = new Set(matches.map((m) => m.id));
  const poolOf = new Map(matches.flatMap((m) => (m.poolId ? [[m.poolId, m] as const] : [])));
  return answers.flatMap((answer) =>
    answer.pools.flatMap((pool) => {
      const mine = poolOf.get(pool.poolId);
      if (!mine) return [];
      return pool.matches
        .filter((m) => !own.has(m.matchId) && m.status !== 'voided')
        .map((m) => ({
          ...m,
          tournamentName: mine.tournamentName,
          sideColors: answer.sideColors,
        }));
    }),
  );
}

/** The Pools of each Tournament, by its address, less those that could not be read. */
async function readPools(
  eventSlug: string,
  slugs: readonly string[],
  signal: AbortSignal,
): Promise<Array<readonly [slug: string, pools: PublicPools]>> {
  const event = `/api/v1/events/${encodeURIComponent(eventSlug)}`;
  const results = await Promise.all(
    slugs.map((slug) =>
      apiRequest<PublicPools>(
        getPublicApiUrl(),
        `${event}/tournaments/${encodeURIComponent(slug)}/pools-with-matches`,
        { signal },
      ),
    ),
  );
  return results.flatMap((result, i) => (result.ok ? [[slugs[i]!, result.data] as const] : []));
}

/**
 * The other bouts of the Fighter's Pools, for "Show all" (ruled 2026-12-25): read when asked for, from the
 * read of the public Pool pages, and again with each new read of the schedule (`readAt`). Each Tournament
 * is read on its own: one that cannot be keeps what it had, and the page says so.
 */
export function useWholePools(
  eventSlug: string,
  matches: readonly ScheduleMatch[],
  { shown, readAt }: { shown: boolean; readAt: number | null },
): { bouts: PoolBout[]; state: 'loading' | 'ready' | 'failed'; retry: () => void } {
  /** By the Tournament's address. */
  const [answers, setAnswers] = useState<Record<string, PublicPools>>({});
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const retry = useCallback(() => {
    setFailed(false);
    setAsked((n) => n + 1);
  }, []);
  const tournaments = poolTournaments(matches);
  const slugs = tournaments.join('/');

  useEffect(() => {
    if (!shown || slugs === '') return;
    let left = false;
    const controller = new AbortController();
    const limit = setTimeout(() => controller.abort(), SCHEDULE_READ_LIMIT_MS);
    void readPools(eventSlug, slugs.split('/'), controller.signal).then((read) => {
      clearTimeout(limit);
      if (left) return;
      setFailed(read.length < slugs.split('/').length);
      setAnswers((before) => ({ ...before, ...Object.fromEntries(read) }));
    });
    return () => {
      left = true;
      clearTimeout(limit);
      controller.abort();
    };
  }, [shown, slugs, eventSlug, asked, readAt]);

  const known = tournaments.flatMap((slug) => answers[slug] ?? []);
  const state = known.length === tournaments.length ? 'ready' : 'loading';
  return {
    bouts: shown ? othersInPools(known, matches) : [],
    state: failed ? 'failed' : state,
    retry,
  };
}
