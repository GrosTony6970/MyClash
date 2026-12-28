'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useI18n } from '@myclash/next-i18n/client';
import { useScoringTheme } from '../../../src/theme/ThemeProvider';
import { getApiUrl } from '../../../src/lib/api-url';
import { rememberPiste } from '../../../src/lib/last-piste';
import { idFromPath, padPath } from '../../../src/lib/nav';
import { useKeepPiste } from '../../../src/hooks/useKeepPiste';
import { useLiceMatches } from '../../../src/hooks/useLiceMatches';
import { usePisteQueue } from '../../../src/hooks/usePisteQueue';
import { partitionLiceMatches } from '../../../src/components/partition-lice-matches';
import type { LiceMatch } from '../../../src/components/lice-match-types';
import { QuarantineInbox } from '../../../src/components/QuarantineInbox';
import { ReadFailed } from '../../../src/components/ReadFailed';
import { SyncBar } from '../../../src/components/SyncBar';
import { OtherTabletBanner } from '../../../src/components/OtherTabletBanner';
import { useOpenPiste } from '../../../src/offline/open-piste';
import { AllMatchesDisclosure } from './_components/AllMatchesDisclosure';
import { GroupedMatchList } from './_components/GroupedMatchList';
import { LiceHeader } from './_components/LiceHeader';
import { TournamentSections } from './_components/TournamentSections';

function MatchSection({
  heading,
  matches,
  emptyLabel,
  testId,
}: {
  heading: string;
  matches: LiceMatch[];
  emptyLabel?: string;
  testId?: string;
}) {
  return (
    <section data-testid={testId} className="mb-6">
      <h2 className="mb-2 text-xs font-bold uppercase tracking-widest text-muted">{heading}</h2>
      {matches.length === 0 && emptyLabel ? (
        <p className="rounded-lg border border-dashed border-border bg-surface px-4 py-6 text-center text-sm text-muted">
          {emptyLabel}
        </p>
      ) : (
        <GroupedMatchList matches={matches} />
      )}
    </section>
  );
}

/** The piste's list is the one the tablet kept: it says so, and from when. */
function ListFromTablet({
  at,
  locale,
  t,
}: {
  at: number;
  locale: string;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  return (
    <p
      role="status"
      data-testid="lice-from-tablet"
      className="mb-4 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-center text-xs font-bold text-warning"
    >
      {t('scoring.lice.listFromTablet', {
        when: new Date(at).toLocaleString(locale, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
        }),
      })}
    </p>
  );
}

/** Tracks the browser's own connectivity, which drives the status strip. */
function useNetworkStatus(): 'online' | 'offline' {
  const [status, setStatus] = useState<'online' | 'offline'>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
  );
  useEffect(() => {
    const goOnline = () => setStatus('online');
    const goOffline = () => setStatus('offline');
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);
  return status;
}

/**
 * Per-lice match list — the screen a piste operator lives on between bouts.
 *
 * Shows what is genuinely running, the next few bouts, and (behind a tap) the
 * piste's whole day including what has already been played, with scores and the
 * referee officiating each one.
 *
 * Routes:
 *   - `/lices` → lice picker
 *   - `/lices/[liceId]` → THIS page
 *   - `/matches/[matchId]` → scoreboard (linked from here)
 */
export default function LiceMatchListPage() {
  const router = useRouter();
  const { t, locale } = useI18n();
  const { chromeScope } = useScoringTheme();
  const networkStatus = useNetworkStatus();
  // From the address, not from `params`: with no network one kept page
  // serves every piste (`idFromPath`).
  const liceId = idFromPath(usePathname(), 'lices');
  // Its check-in says which piste it scores: two tablets on one are told (ruling 953).
  useOpenPiste(liceId);

  const apiUrl = getApiUrl();
  const { data, readFromTabletAt, loading, sessionExpired, failed, unreachable, refresh } =
    useLiceMatches(apiUrl, liceId);
  // The piste this tablet works on, however it got here: a card of the list,
  // the Back of a bout, a link (`last-piste.ts`). Only once the SERVER gave its
  // list to the person who is signed in: the Back of the browser after a
  // sign-out, or after another person's sign-in, remembers nothing.
  const serverGaveIt = readFromTabletAt === null && data?.liceId === liceId;
  useEffect(() => {
    if (liceId && serverGaveIt) rememberPiste(liceId);
  }, [liceId, serverGaveIt]);
  // Between two bouts is where the entries not sent are seen, and sent.
  const { syncEngine, syncState } = usePisteQueue(apiUrl, refresh);
  // Every bout of the piste, kept for a cut of the network (ruling 4).
  useKeepPiste(apiUrl, liceId);
  const [inboxOpen, setInboxOpen] = useState(false);

  useEffect(() => {
    if (sessionExpired) router.replace(padPath('/login'));
  }, [sessionExpired, router]);

  // Defensive: a 200 carrying an unexpected body must render an empty piste,
  // not throw. The previous version read `data.queue.length` straight off the
  // payload and white-screened on anything that wasn't the exact shape.
  const { live, next, all } = partitionLiceMatches(data?.matches ?? []);

  if (loading) {
    return (
      // Same scope as the loaded state below, or the screen changes surface
      // the moment the fetch lands.
      <main
        id="main-content"
        data-theme={chromeScope}
        className="flex min-h-screen items-center justify-center bg-background text-foreground"
      >
        <p className="text-muted">{t('scoring.lice.loadingMatch')}</p>
      </main>
    );
  }

  return (
    // Own data-theme — this is the app's chrome (see MatchHeader: "hybrid:
    // light chrome, dark scoring area"). Tokens inherit from <body>, so a
    // region that differs from the pad needs its own scope to override with.
    <main
      id="main-content"
      data-theme={chromeScope}
      className="min-h-screen flex flex-col bg-background text-foreground"
    >
      {/* Sticky, not fixed: the operator scrolls a 60-bout day and still has to
          know which piste this is, but fixed chrome leaves the flow and paints
          over whatever the root layout puts above it. */}
      {/* `bg-background` on the wrapper is load-bearing: the bar's tint is
          see-through (`bg-success/15`), so without an opaque backdrop the match
          list would scroll visibly through it. */}
      <div className="sticky top-0 z-sticky bg-background">
        <SyncBar
          networkStatus={networkStatus}
          syncState={syncState}
          syncEngine={syncEngine}
          onReview={() => setInboxOpen(true)}
        />
        <OtherTabletBanner />
        <LiceHeader liceName={data?.liceName ?? null} />
      </div>

      {/* max-w-5xl, not 3xl: the pool grid is the admin Matches table (seven
          columns, clubs included) and at 3xl it pushed Lice and Status off the
          side on the 1024px tablets the pistes actually run. */}
      <div className="flex-1 p-4 max-w-5xl w-full mx-auto">
        {/* No list yet and no network: "No next match" would be a guess. A list
            already read stays on screen, whatever the network does. */}
        {!data && unreachable ? (
          <p
            role="status"
            data-testid="lice-unreachable"
            className="rounded-lg border border-dashed border-border bg-surface px-4 py-6 text-center text-sm text-muted"
          >
            {t('scoring.lice.listUnreachable')}
          </p>
        ) : !data && failed ? (
          <ReadFailed message={t('scoring.lice.listFailed')} onRetry={() => void refresh()} />
        ) : (
          <>
            {/* The list came off the tablet: said with the DAY of the read, as a
                bout's copy is (operator ruling 10), before a card is tapped. */}
            {readFromTabletAt !== null && (
              <ListFromTablet at={readFromTabletAt} locale={locale} t={t} />
            )}
            {/* Only rendered when something is genuinely running or paused. */}
            {live.length > 0 && (
              <MatchSection heading={t('scoring.lice.live')} matches={live} testId="live-section" />
            )}
            <MatchSection
              heading={t('scoring.lice.nextMatchLabel')}
              matches={next}
              emptyLabel={t('scoring.lice.noNextMatch')}
            />
            <AllMatchesDisclosure matches={all} />
            <TournamentSections matches={all} apiUrl={apiUrl} liceId={liceId ?? ''} />
          </>
        )}
      </div>

      <QuarantineInbox
        open={inboxOpen}
        onClose={() => setInboxOpen(false)}
        syncEngine={syncEngine}
      />
    </main>
  );
}
