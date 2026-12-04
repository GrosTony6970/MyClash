'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { refreshThrottle } from './refresh-throttle';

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
 */
export function TeamPageRefresh({ teamId }: { teamId: string }) {
  const router = useRouter();
  const [throttle] = useState(() =>
    refreshThrottle(() => router.refresh(), TEAM_PAGE_REFRESH_GAP_MS),
  );
  useEffect(() => () => throttle.stop(), [throttle]);

  useRealtimeWithFallback({
    channelName: `team-page-red-${teamId}`,
    table: 'matches',
    filter: `red_team_id=eq.${teamId}`,
    onEvent: throttle.poke,
    onFallbackPoll: throttle.poke,
  });
  useRealtimeWithFallback({
    channelName: `team-page-blue-${teamId}`,
    table: 'matches',
    filter: `blue_team_id=eq.${teamId}`,
    onEvent: throttle.poke,
    onFallbackPoll: throttle.poke,
  });
  return null;
}
