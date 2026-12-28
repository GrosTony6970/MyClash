'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { drawAgain } from '@/lib/draw-again';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { refreshThrottle, type RefreshThrottle } from './refresh-throttle';

/** The gap between two draws of the page: at most 6 a minute per open page. */
export const TEAM_PAGE_REFRESH_GAP_MS = 10_000;

/**
 * Draws the team page again on the server while one of its bouts changes (call 13): the team's
 * bouts as red and as blue, on `matches`, as the Pool standings do. It polls while the socket is
 * down (`useRealtimeWithFallback`).
 *
 * Race, named: every Exchange of a bout updates its `matches` row, and with the socket down both
 * bindings poll. Each draw re-reads the page and prices all the team's bouts, per viewer. So the
 * two bindings share ONE throttle: at most one draw per 10 s, the last change of a gap drawn at its
 * end. The draw is the server's read, so it never shows less than the changes it follows.
 *
 * A second race: an event can land after the page is left (the channel's removal is async), and
 * would draw whatever page the visitor went to. Each mount builds its own throttle in the effect
 * and stops it for good in the cleanup, so a late event pokes a stopped throttle (closing review
 * 2, M7). StrictMode's mount, unmount and mount in development builds a second one.
 *
 * With no network it draws nothing (`drawAgain`): the phone would load its copy every 10 seconds.
 */
export function TeamPageRefresh({ teamId }: { teamId: string }) {
  const router = useRouter();
  const throttle = useRef<RefreshThrottle | null>(null);
  useEffect(() => {
    let left = false;
    const own = refreshThrottle(() => void drawAgain(router, () => left), TEAM_PAGE_REFRESH_GAP_MS);
    throttle.current = own;
    return () => {
      left = true;
      own.stop();
    };
  }, [router]);
  const poke = useCallback(() => throttle.current?.poke(), []);

  useRealtimeWithFallback({
    channelName: `team-page-red-${teamId}`,
    table: 'matches',
    filter: `red_team_id=eq.${teamId}`,
    onEvent: poke,
    onFallbackPoll: poke,
  });
  useRealtimeWithFallback({
    channelName: `team-page-blue-${teamId}`,
    table: 'matches',
    filter: `blue_team_id=eq.${teamId}`,
    onEvent: poke,
    onFallbackPoll: poke,
  });
  return null;
}
