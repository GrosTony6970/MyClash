'use client';

import { apiRequest } from '@myclash/api-client';
import { useEffect, useState } from 'react';

export type NotificationSource =
  | 'reviewQueue'
  | 'profileClaims'
  | 'rulesetSharing'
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
export function useNotificationsSummary(
  apiUrl: string,
  enabled: boolean,
): NotificationsSummary | null {
  const [summary, setSummary] = useState<NotificationsSummary | null>(null);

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
      if (r.ok) setSummary(r.data);
      // Still refused: the count is no longer known, so none is shown. A network hiccup keeps
      // the last count: the bell is informational, and the next interval tries again.
      else if (r.kind === 'unauthenticated') setSummary(null);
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
