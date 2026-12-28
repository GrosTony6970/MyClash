'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../../src/theme/ThemeProvider';
import { ThemeSwitcher } from '../../src/theme/ThemeSwitcher';
import { apiRequest, failureFromError, fetchMe } from '@myclash/api-client';
import { api } from '../../src/lib/api';
import { getApiUrl } from '../../src/lib/api-url';
import {
  holderFromReads,
  isArrival,
  pisteToOpen,
  pisteWithNoNetwork,
  rememberedPiste,
  signedInAs,
} from '../../src/lib/last-piste';
import { padPath } from '../../src/lib/nav';
import {
  answeredFault,
  neverLanded,
  resolveStaffSession,
} from '../../src/lib/staff-session-decision';
import { EventBanner } from '../../src/components/EventBanner';
import { isLiveStatus } from '../../src/components/partition-lice-matches';
import { MatchStatusPill } from './[liceId]/_components/MatchStatusPill';
import { StartOfflineDrill } from '../../src/components/StartOfflineDrill';

interface LiceAssignment {
  liceId: string;
  liceName: string;
  eventName: string;
  tournamentName: string;
  /**
   * Status of the lice's current match, NOT merely whether one exists.
   *
   * The payload's `current` falls back to the next scheduled bout when nothing
   * is running, so `currentMatch != null` was never a liveness signal — which
   * is why this page used to pulse a LIVE pill on every piste that simply had
   * something coming up.
   */
  currentMatchStatus: string | null;
}

export default function LicePickerPage() {
  const router = useRouter();
  const { t } = useI18n();
  // Chrome, like /lices/[liceId]. This page used to carry NO data-theme and so
  // inherited the pad scope from <body> — which is why tapping through to the
  // per-lice list flashed from dark to light (known-deviations D9).
  const { chromeScope } = useScoringTheme();
  // Every branch below is the same screen in a different state, so they must
  // all render in the same scope or the page changes surface while it loads.
  const shellClass = 'min-h-screen bg-background text-foreground';

  const [assignments, setAssignments] = useState<LiceAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Ended with the page, as the start page's reads are.
    const page = new AbortController();
    void (async () => {
      let leaving = false;
      try {
        // Staff PIN session, or fall back to a claimed account session.
        // This asked for `me.type !== 'user'` until 2026-08-20, behind a
        // `{ type: string }` cast. /me answers claimed | guest | anonymous and
        // never emitted 'user', so the fallback could not pass and every
        // organiser without a PIN was bounced to /login holding a valid
        // session. The decision is now a tested pure module.
        const staff = await apiRequest<{ account?: { id?: string } }>(
          getApiUrl(),
          '/api/v1/staff-auth/me',
        );
        const account = staff.ok ? null : await fetchMe(getApiUrl(), { signal: page.signal });
        if (page.signal.aborted) return;
        const decision = resolveStaffSession(
          staff.ok,
          account?.ok ? account.data : null,
          answeredFault(account),
          neverLanded(staff) || neverLanded(account),
        );
        if (decision.kind === 'unverified') {
          setError(t('common.identityUnchecked'));
          return;
        }
        // No network: as the start page does, the last piste from the tablet's copy.
        if (decision.kind === 'no_network') {
          leaving = true;
          router.replace(padPath(pisteWithNoNetwork(rememberedPiste())));
          return;
        }
        if (decision.kind === 'sign_in') {
          router.replace(padPath('/login'));
          return;
        }
        // The server said who is signed in: another person than the one this
        // tablet last saw does not get that person's piste.
        signedInAs(holderFromReads(staff, account));

        let lices: Array<{
          id: string;
          name: string;
          event?: { name?: string };
          currentMatch?: { id?: string; status?: string | null; tournamentName?: string | null };
        }>;
        try {
          lices = await api.get('/api/v1/staff/assigned-lices');
        } catch (err) {
          // Only a 401 or a 403 says "nobody is signed in". A server that
          // restarts or a dead network is a failed load: it sent a whole table
          // to the sign-in screen. Thrown on, it reaches the Retry below.
          if (failureFromError(err).kind !== 'unauthenticated') throw err;
          if (page.signal.aborted) return;
          router.replace(padPath('/login'));
          return;
        }
        if (page.signal.aborted) return;
        // On arrival the last piste opens at once, when it is still one of
        // these. `replace`: Back does not come back to an address that leaves.
        const arriving = isArrival(window.location.search);
        const open = pisteToOpen(
          arriving,
          lices.map((lice) => lice.id),
          rememberedPiste(),
        );
        if (open) {
          leaving = true;
          router.replace(padPath(`/lices/${open}`));
          return;
        }
        // The list is shown, and its address is no longer an arrival: the
        // browser's Back from a piste shows the list, as the link does.
        if (arriving) router.replace(padPath('/lices'));
        setAssignments(
          lices.map((lice) => ({
            liceId: lice.id,
            liceName: lice.name,
            eventName: lice.event?.name ?? '',
            tournamentName: lice.currentMatch?.tournamentName ?? '',
            currentMatchStatus: lice.currentMatch?.status ?? null,
          })),
        );
      } catch {
        if (!page.signal.aborted) setError(t('scoring.lice.loadAssignmentsError'));
      } finally {
        // On its way to a piste the screen keeps "Loading": the list is not flashed.
        if (!leaving && !page.signal.aborted) setLoading(false);
      }
    })();
    return () => page.abort();
  }, [router, t]);

  if (loading) {
    return (
      <main data-theme={chromeScope} className={`flex items-center justify-center ${shellClass}`}>
        <p className="text-muted">{t('scoring.lice.loadingAssignments')}</p>
      </main>
    );
  }

  if (error) {
    return (
      <main
        data-theme={chromeScope}
        className={`flex items-center justify-center p-8 ${shellClass}`}
      >
        <div className="text-center">
          <p className="text-danger mb-4">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="text-sm text-muted hover:text-foreground underline"
          >
            {t('scoring.lice.retry')}
          </button>
        </div>
      </main>
    );
  }

  if (assignments.length === 0) {
    return (
      <main
        data-theme={chromeScope}
        className={`flex flex-col items-center justify-center p-8 ${shellClass}`}
      >
        <div className="text-center max-w-sm">
          <h1 className="text-xl font-bold mb-2">{t('scoring.lice.noAssignedTitle')}</h1>
          <p className="text-muted text-sm">{t('scoring.lice.noAssignedDescription')}</p>
        </div>
      </main>
    );
  }

  return (
    <main data-theme={chromeScope} className={`p-6 ${shellClass}`}>
      {/*
        One centred column for the header AND the cards. This screen used to be
        the only one in the app hugging the left edge: the grid carried a
        max-w-lg with no mx-auto, and the header no constraint at all — while
        every other route here, including this page's own loading/error/empty
        states above, centres.
      */}
      <div className="mx-auto w-full max-w-lg">
        {/* Names the event and owns the sign-out this header used to carry. */}
        <EventBanner />
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">{t('scoring.lice.yourLices')}</h1>
            <p className="text-muted text-sm mt-1">{t('scoring.lice.selectLice')}</p>
          </div>
          <ThemeSwitcher />
        </header>

        <div className="grid gap-4">
          {assignments.map((assignment) => (
            <button
              key={assignment.liceId}
              data-testid="piste-card"
              onClick={() => router.push(padPath(`/lices/${assignment.liceId}`))}
              className="bg-surface hover:bg-border border border-border rounded-xl p-5 text-left transition-colors"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">{assignment.liceName}</h2>
                  <p className="text-muted text-sm">
                    {[assignment.tournamentName, assignment.eventName].filter(Boolean).join(' - ')}
                  </p>
                </div>
                {isLiveStatus(assignment.currentMatchStatus) ? (
                  <MatchStatusPill status={assignment.currentMatchStatus!} />
                ) : (
                  <span className="text-muted text-sm">-&gt;</span>
                )}
              </div>
            </button>
          ))}
        </div>

        <StartOfflineDrill />
      </div>
    </main>
  );
}
