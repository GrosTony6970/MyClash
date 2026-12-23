'use client';

import { apiRequest } from '@myclash/api-client';
import { useEffect, useState } from 'react';

export type NotificationSource =
  | 'reviewQueue'
  | 'profileClaims'
  | 'penaltyRulesets'
  | 'scoringRulesets'
  | 'safetyReports'
  | 'aiFindings'
  | 'broadcastFailures'
  | 'aiScanCrashes';

/** What the API answers: a count that was not read is null and named in `notRead`, never 0. */
export type NotificationsSummary = Record<
  Exclude<NotificationSource, 'safetyReports'>,
  number | null
> & {
  /** Absent below super admin. */
  safetyReports?: number | null;
  notRead: NotificationSource[];
  total: number;
};

/** What the bell has: the counts, a first read that failed, or no answer yet (null). */
export type BellCounts = NotificationsSummary | 'not read' | null;

const POLL_INTERVAL_MS = 60_000;

/**
 * Polls /api/v1/admin/notifications/summary every 60 s. Drives the
 * sidebar's counts and the header notification bell.
 *
 * `enabled` is the super-admin gate — the SuperAdminShell already
 * confirms admin status against /me, so consumers can pass true once
 * they're inside the shell. When false, no fetches run and the hook
 * returns null.
 *
 * The hook fetches once on mount + at every interval; consumers
 * default count to 0 while `null` so zero-state pills don't flash.
 */
export function useNotificationsSummary(apiUrl: string, enabled: boolean): BellCounts {
  const [summary, setSummary] = useState<BellCounts>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    async function tick() {
      // Through the shared client: a login past its hour is renewed once and the read retried.
      // A raw fetch kept the last count forever once the login lapsed (old-code review D2).
      const r = await apiRequest<NotificationsSummary>(
        apiUrl,
        '/api/v1/admin/notifications/summary',
      );
      if (cancelled) return;
      // An older API's answer, for the minute of a deploy, has no `notRead`: it is no count.
      if (r.ok && Array.isArray(r.data?.notRead)) setSummary(r.data);
      // Still refused: the count is no longer known, so none is shown. A network hiccup keeps
      // the last count: the bell is informational, and the next interval tries again.
      else if (!r.ok && r.kind === 'unauthenticated') setSummary(null);
      // Nothing was ever read: a quiet bell would say that nothing waits (ruling 1619).
      else setSummary((last) => last ?? 'not read');
    }

    void tick();
    const interval = setInterval(() => void tick(), POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [apiUrl, enabled]);

  return summary;
}
