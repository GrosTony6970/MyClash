'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { BoutNotLoadedView, MatchView, NoMatchView } from '../../../src/components/MatchView';
import { QuarantineInbox } from '../../../src/components/QuarantineInbox';
import { RememberedUndos } from '../../../src/components/RememberedUndos';
import { SyncBar } from '../../../src/components/SyncBar';
import { OtherTabletBanner } from '../../../src/components/OtherTabletBanner';
import { useOpenPiste } from '../../../src/offline/open-piste';
import { useKeepPiste } from '../../../src/hooks/useKeepPiste';
import { useSignInWhenSessionEnded } from '../../../src/hooks/useSignInWhenSessionEnded';
import {
  useRetryAfterError,
  useSendEnded,
  useSendWhileOffline,
  useSyncState,
} from '../../../src/offline/use-sync-state';
import { useI18n } from '@myclash/next-i18n/client';
import { getApiUrl } from '../../../src/lib/api-url';
import type { PresentationStep } from '@myclash/types/presentation';
import type { ShownBout } from '../../../src/lib/bout-read';
import { withPressedStep } from '../../../src/lib/pressed-step';
import { readBoutOntoScreen } from '../../../src/lib/bout-screen-read';
import { getSyncEngine } from '../../../src/offline/sync';
import { idFromPath, safeReturnHref, staffRoutePrefix } from '../../../src/lib/nav';

/** How often a bout opened with no network is asked for again. */
const BOUT_NOT_LOADED_RETRY_MS = 5_000;

/**
 * Per-match scoring route. Lets the admin bracket deep-link straight
 * into the scoring UI for one match — no lice context required.
 *
 * The bout is read by `readBoutOntoScreen` (`src/lib/bout-screen-read.ts`). Each good read is
 * kept on the tablet, and a read that finds no network opens that copy
 * (`src/offline/kept-bout.ts`).
 */
export default function MatchScoringPage() {
  const { t } = useI18n();
  const apiUrl = getApiUrl();
  // Durable offline sync: exchanges are written to an IndexedDB outbox and POSTed by
  // this engine (immediately when online, on reconnect when offline). Singleton per tab.
  const syncEngine = useMemo(() => getSyncEngine(apiUrl), [apiUrl]);
  const syncState = useSyncState(syncEngine);

  // From the address, not from `params`: with no network one kept page
  // serves every bout (`idFromPath`).
  const matchId = idFromPath(usePathname(), 'matches');
  // The bout on screen and where it came from, as ONE state: `readAt` is the
  // time of the tablet's copy, and null for the server's own answer. Two states
  // could say "from the tablet" over a bout the server just gave.
  const [shown, setShown] = useState<ShownBout | null>(null);
  const match = shown?.match ?? null;
  const fromTablet = shown !== null && shown.readAt !== null;
  const [loading, setLoading] = useState(true);
  // The last read of the bout met no network.
  const [unreachable, setUnreachable] = useState(false);
  const [quarantineOpen, setQuarantineOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [networkStatus, setNetworkStatus] = useState<'online' | 'offline'>(
    typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online',
  );
  // `?externalDisplay=<url>` is the optional projection-screen link the
  // admin sets when proxying this view via /scoring/*. `?return=<url>`
  // is the admin page the operator came from — its back-link target
  // (resolves on admin.${DOMAIN}, sidestepping the /scoring prefix that
  // a root-relative /lices/{id} link would lose). `routePrefix` is
  // `/scoring` under the admin proxy, '' on the canonical scoring
  // subdomain — prefixes in-app match navigation so prev/next tiles
  // don't escape the mount.
  const [externalDisplayUrl, setExternalDisplayUrl] = useState<string | null>(null);
  const [backHref, setBackHref] = useState<string | null>(null);
  const [routePrefix, setRoutePrefix] = useState('');
  const [returnParam, setReturnParam] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const ext = url.searchParams.get('externalDisplay');
    const ret = url.searchParams.get('return');
    /* eslint-disable react-hooks/set-state-in-effect -- one-time sync of UI state from window.location on mount (SSR-safe). */
    setExternalDisplayUrl(ext);
    setReturnParam(ret);
    setBackHref(safeReturnHref(ret, window.location.origin));
    setRoutePrefix(staffRoutePrefix(window.location.pathname));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // Build in-scoring match hrefs (prev/next tiles) that carry the
  // /scoring prefix + forward return/externalDisplay so the back-link
  // and projection link keep working after a tile jump.
  const buildMatchHref = useCallback(
    (id: string) => {
      const qs = new URLSearchParams();
      if (returnParam) qs.set('return', returnParam);
      if (externalDisplayUrl) qs.set('externalDisplay', externalDisplayUrl);
      const s = qs.toString();
      return `${routePrefix}/matches/${id}${s ? `?${s}` : ''}`;
    },
    [routePrefix, returnParam, externalDisplayUrl],
  );

  // No press waits for the send (ruling 316): the bout is read again when a
  // send has ended. Above the effect that starts the first send.
  const readBoutAgain = useCallback(() => setRefreshKey((key) => key + 1), []);
  useSendEnded(syncEngine, readBoutAgain);
  useSendWhileOffline(syncEngine, syncState);
  useRetryAfterError(syncEngine, syncState);
  useSignInWhenSessionEnded();
  // The bouts after this one, for a "Next match" with no network (ruling 4).
  useKeepPiste(apiUrl, match?.liceId);
  // Its check-in says which piste it scores: two tablets on one are told (ruling 953).
  useOpenPiste(match?.liceId);

  useEffect(() => {
    const handleOnline = () => {
      setNetworkStatus('online');
      // What was queued with no network. Not `sendBehind`: a send that left
      // before the network came back would take this one down with it.
      syncEngine.sendAfterReconnect();
      // Whatever the queue holds: an empty one ends no send, so nothing else
      // read a bout opened with no network. The race is this read against the
      // read at the end of that send, and `boutReads` below settles it: the
      // newest answer wins. A hit tapped while it is on its way is in the
      // tablet's queue, and the score counts it as it does after every send.
      readBoutAgain();
    };
    const handleOffline = () => setNetworkStatus('offline');
    window.addEventListener('online', handleOnline);
    // A tablet opened again while online gets no `online` event: send what it
    // holds now, or the bar is green over hits that wait.
    syncEngine.sendBehind();
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncEngine, readBoutAgain]);

  // The screen says the bout opens when the network is back, and the `online`
  // event alone does not keep that word: a tablet that kept its access point
  // while the uplink dropped gets none. So a bout not loaded is asked for
  // again until it is. A bout opened from the tablet's copy is not loaded
  // either: the server has not said it. One on screen whose last read got no
  // answer is asked for too: with an empty queue no send ends, and no other
  // read would come.
  const awaitsServer = unreachable;
  useEffect(() => {
    if (!awaitsServer) return;
    const timer = window.setInterval(readBoutAgain, BOUT_NOT_LOADED_RETRY_MS);
    return () => window.clearInterval(timer);
  }, [awaitsServer, readBoutAgain]);

  // The server's bout has just replaced the tablet's copy: the network is
  // back, with or without an `online` event. Send what the tablet holds; the
  // retry above asks for the bout only.
  const shownFromTablet = useRef(false);
  useEffect(() => {
    if (shownFromTablet.current && !fromTablet) syncEngine.sendBehind();
    shownFromTablet.current = fromTablet;
  }, [fromTablet, syncEngine]);

  // The race: two sends end close together (two hits in a row) and each reads
  // the bout. An answer that lands after a LATER read's answer must not win.
  // Counted, not cancelled: until a later answer lands, an earlier one is the
  // best the screen has (the later read may find no network).
  const boutReads = useRef({ asked: 0, shown: 0 });
  // The race: a press of the presentation is answered while an older read is on its way. The press
  // counts as asked at its answer: a read asked before it does not put the old step back.
  const pressed = useRef({ matchId: '', read: 0 });
  const onPresented = useCallback(
    (step: PresentationStep | null) => {
      if (!matchId) return;
      pressed.current = { matchId, read: boutReads.current.asked };
      setShown((now) => withPressedStep(now, matchId, step));
    },
    [matchId],
  );
  // A read still on its way when the screen leaves (a session that ended goes to sign-in) must
  // not act on it (`readBoutOntoScreen`). Per mount, not per read: a later read cancels nothing.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!matchId) return;
    const read = (boutReads.current.asked += 1);
    void readBoutOntoScreen(apiUrl, matchId, {
      left: () => !mounted.current,
      noLaterShown: () => read >= boutReads.current.shown,
      isNewestAnswer: () => {
        if (read < boutReads.current.shown) return false;
        boutReads.current.shown = read;
        return true;
      },
      olderThanPress: () => pressed.current.matchId === matchId && read <= pressed.current.read,
      setShown,
      setUnreachable,
      setLoading,
    });
  }, [matchId, apiUrl, refreshKey]);

  if (loading) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center">
        <p className="text-muted">{t('scoring.lice.loadingMatch')}</p>
      </main>
    );
  }

  return (
    <main id="main-content" className="min-h-screen flex flex-col">
      <SyncBar
        networkStatus={networkStatus}
        syncState={syncState}
        syncEngine={syncEngine}
        onReview={() => setQuarantineOpen(true)}
      />
      <OtherTabletBanner />
      {/* An undo the tablet wrote down is settled with the server (rulings 350, 354). */}
      {matchId && (
        <RememberedUndos
          key={matchId}
          engine={syncEngine}
          apiUrl={apiUrl}
          matchId={matchId}
          onSettled={readBoutAgain}
        />
      )}

      {match ? (
        <MatchView
          // A new screen when the server's bout replaces the copy: the copy's
          // screen holds the tablet's clock and lists and no neighbour, and
          // keeps none. Mounted again, it reads them all, as a first open does.
          key={fromTablet ? 'copy' : 'server'}
          match={match}
          apiUrl={apiUrl}
          networkStatus={networkStatus}
          syncEngine={syncEngine}
          onRefresh={readBoutAgain}
          externalDisplayUrl={externalDisplayUrl}
          backHref={backHref}
          buildMatchHref={buildMatchHref}
          readFromTabletAt={shown?.readAt ?? null}
          rulesChanged={shown?.rulesChanged ?? false}
          onPresented={onPresented}
        />
      ) : unreachable ? (
        <BoutNotLoadedView onRetry={readBoutAgain} />
      ) : (
        <NoMatchView mode="match" />
      )}

      <QuarantineInbox
        open={quarantineOpen}
        onClose={() => setQuarantineOpen(false)}
        syncEngine={syncEngine}
      />
    </main>
  );
}
