'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef } from 'react';
import { keptAt } from '@/lib/kept-pages';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { refreshThrottle, type RefreshThrottle } from './refresh-throttle';

/** Does the host this page came from answer? Any answer will do. */
async function networkAnswers(): Promise<boolean> {
  try {
    // raw-fetch-exempt: a small file of this site, not the API, whose reads are counted per hall.
    await fetch('/manifest.json', { method: 'HEAD', cache: 'no-store' });
    return true;
  } catch {
    return false;
  }
}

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
 * With no network, Next turns a refresh that fails into a load of the page, and the phone gives its copy:
 * again and again, every 10 seconds. So a small read goes first, and no answer means no draw.
 */
export function TeamPageRefresh({ teamId }: { teamId: string }) {
  const router = useRouter();
  const throttle = useRef<RefreshThrottle | null>(null);
  useEffect(() => {
    let left = false;
    const draw = async () => {
      // A page the phone kept stays as it was, under its banner, whose Retry loads the page of now.
      if (keptAt(window.location.pathname) !== null) return;
      if ((await networkAnswers()) && !left) router.refresh();
    };
    const own = refreshThrottle(() => void draw(), TEAM_PAGE_REFRESH_GAP_MS);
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
