'use client';

import { useCallback, useMemo, useState } from 'react';
import { FreshnessChip } from '@myclash/ui';
import { apiRequest, fetchRenewingLogin } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { useRealtimeDisabled } from '@/lib/supabase-browser';
import { BackLink } from '@/components/BackLink';
import { ShareButton } from '@/components/ShareButton';
import { OpensInto } from '@/components/OpensInto';
import { useI18n } from '@myclash/next-i18n/client';
import type { LineupRow } from '@myclash/types/lineups';
import type { BoutScorers } from '@myclash/types/public-team';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { useMatchLiveChannel } from './use-match-live-channel';
import { useMatchOrders } from './use-match-orders';
import { useReadUntilCome, useUnreadFeed } from './use-unread-feed';
import { OrdersReveal } from './orders-reveal';
import { MatchWeaponsLines } from './match-weapons';
import { MatchEventFeed } from './match-event-feed';
import { BoutHeadToHead } from './match-head-to-head';
import { ScoreBoard } from './score-board';
import { summaryOnSides } from './summary-sides';
import { useShownStep } from './use-shown-step';
import { WhoScored } from './who-scored';
import { liveSheet } from './who-scored-read';
import {
  mapMatchRow,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchScoreCorrection,
  type MatchRow,
  type MatchSummary,
} from './match-row';

interface Props {
  matchId: string;
  /** For the team links (`teamHref`). */
  eventSlug: string;
  initialMatch: MatchRow;
  /** "Who scored", as the server read it for a completed team bout (`WhoScored`); else null. */
  initialScorers: BoutScorers | null;
  initialSummary: MatchSummary;
  /** Null, here, for the cards and for the score corrections: the server could not read them. */
  initialExchanges: ExchangeRow[] | null;
  initialPenalties: MatchPenaltyRow[] | null;
  initialCorrections: MatchScoreCorrection[] | null;
  initialProtests: MatchProtest[];
  /** A team bout's line-ups, read with the protests; `[]` on a Fighter's bout. */
  initialLineups: LineupRow[];
  /** The bouts between its two fighters (`BoutHeadToHead`); null when the server could not read them. */
  initialHeadToHead: HeadToHead | null;
  /** Where the top back-link leads (validated root-relative path). */
  backHref: string;
  /** What the back-link says, as a key: `backLabelKey` of `@/lib/bout-page` decides. */
  backLabelKey: string;
  /** The bout's plain address, for its Share button: `boutPagePath` of `@/lib/bout-page`. */
  sharePath: string;
}

export function MatchLiveView({
  matchId,
  eventSlug,
  initialMatch,
  initialScorers,
  initialSummary,
  initialExchanges,
  initialPenalties,
  initialCorrections,
  initialProtests,
  initialLineups,
  initialHeadToHead,
  backHref,
  backLabelKey,
  sharePath,
}: Props) {
  // Resolved here, not handed down from the server page: a server-resolved URL
  // is the docker-internal host, which the browser can't reach — the polling
  // fallback and post-reconnect catch-up refresh both run in the browser.
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const [match, setMatch] = useState<MatchRow>(initialMatch);
  const [named, setNamed] = useState<MatchSummary>(initialSummary);
  // Every part below reads this one: the names stand on the sides that the bout has now (ruling 1982).
  const summary = useMemo(() => summaryOnSides(named, match), [named, match]);
  const [exchanges, setExchanges] = useState<ExchangeRow[]>(initialExchanges ?? []);
  const [penalties, setPenalties] = useState<MatchPenaltyRow[]>(initialPenalties ?? []);
  const [corrections, setCorrections] = useState<MatchScoreCorrection[]>(initialCorrections ?? []);
  // What moves the score beside the hits is one thing to the reader: read again as one.
  const { unread, came } = useUnreadFeed({
    hits: initialExchanges,
    cards: initialPenalties && initialCorrections,
  });
  const [protests, setProtests] = useState<MatchProtest[]>(initialProtests);
  const [lineups, setLineups] = useState<LineupRow[]>(initialLineups);
  const replay = useShownStep(match, { exchanges, penalties, corrections }, summary);
  const teamBout = !!(match.redTeamId || match.blueTeamId);
  const live = match.status !== 'completed' && match.status !== 'voided';
  const orders = useMatchOrders(matchId, initialSummary.orders, teamBout && live, match);
  // disable_realtime kill-switch — when on, the channel hook degrades to polling.
  const realtimeDisabled = useRealtimeDisabled();

  // A finished match is static — no realtime channel needed.
  const isFinal = initialMatch.status === 'completed' || initialMatch.status === 'voided';

  /**
   * The line-up list, read whole. Two reads can be in flight together — the reconnect backfill's
   * and one a line-up event started (coalesced by the channel) — and land out of order: the last
   * answer wins, so the page can show the older line-up until the next event or poll. The same
   * shape as the page's other refreshes.
   */
  const refreshLineups = useCallback(async () => {
    const res = await apiRequest<LineupRow[]>(apiUrl, `/api/v1/matches/${matchId}/lineups`);
    if (res.ok) setLineups(res.data);
  }, [matchId, apiUrl]);

  /**
   * Volatile state only. `/summary` is deliberately absent: fighter names,
   * clubs, referees, `scoringConfig`, `bestOf` and `matchFormat` do not change
   * mid-bout, and leaving it out takes the fallback poll from six requests to
   * five — see FALLBACK_POLL_MS for why that margin matters at a venue, where
   * every phone shares one public IP. Who is on the piste is a sixth read, on a
   * team bout only: a Fighter's bout stays at five.
   *
   * Says whether the score and the Exchanges were read: a poll that failed is no update.
   */
  const refreshLive = useCallback(async () => {
    try {
      const [matchRes, exRes, penaltyRes, correctionRes, protestRes] = await Promise.all([
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}`, { credentials: 'include' }),
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}/exchanges`, {
          credentials: 'include',
        }),
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}/penalties`, {
          credentials: 'include',
        }),
        apiRequest<MatchScoreCorrection[]>(apiUrl, `/api/v1/matches/${matchId}/score-corrections`),
        apiRequest<MatchProtest[]>(apiUrl, `/api/v1/matches/${matchId}/protests`),
        teamBout && refreshLineups(),
      ]);
      if (matchRes.ok) setMatch(mapMatchRow((await matchRes.json()) as Record<string, unknown>));
      if (exRes.ok) setExchanges((await exRes.json()) as ExchangeRow[]);
      if (penaltyRes.ok) setPenalties((await penaltyRes.json()) as MatchPenaltyRow[]);
      if (correctionRes.ok) setCorrections(correctionRes.data);
      if (protestRes.ok) setProtests(protestRes.data);
      came(exRes.ok, penaltyRes.ok && correctionRes.ok);
      return matchRes.ok && exRes.ok;
    } catch {
      return false; // network failure — stay with current state
    }
  }, [matchId, apiUrl, teamBout, refreshLineups, came]);

  /** Everything, summary included — the reconnect backfill, where a referee or
   *  config change made during the outage also has to land. Says what `refreshLive` says. */
  const refresh = useCallback(async () => {
    const [read] = await Promise.all([
      refreshLive(),
      (async () => {
        try {
          const res = await fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}/summary`, {
            credentials: 'include',
          });
          if (res.ok) setNamed((await res.json()) as MatchSummary);
        } catch {
          // network failure — stay with current state
        }
      })(),
    ]);
    return read;
  }, [refreshLive, matchId, apiUrl]);

  useReadUntilCome({ unread, off: isFinal }, refreshLive);

  const { freshness, landed } = useMatchLiveChannel({
    matchId,
    isFinal,
    // The live row, not the initial one — a bout that starts while the page is
    // open must speed the poll up, and a hidden one that ends stop it, without a reload.
    match,
    realtimeDisabled,
    refresh,
    refreshLive,
    setMatch,
    setExchanges,
    setPenalties,
    setCorrections,
    setProtests,
    refreshLineups,
  });

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-lg px-4 py-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        {/* In a box of its own: the link aligns itself to the top of a row. */}
        <div>
          <BackLink href={backHref} label={t(backLabelKey)} />
        </div>
        {/* Not on a bout the public cannot read: the link would say "not found". */}
        {!match.hiddenFromPublic && <ShareButton path={sharePath} />}
      </div>

      {/* Freshness — the shared chip, so this page and the TV board can no
          longer disagree about what is true. A finished match is static and has
          nothing to be fresh about, so it says nothing at all. Otherwise the
          chip stays up even while the poll is carrying the page: for a
          spectator refreshing a phone, "updates are slower" is worth knowing,
          which is the judgement `polling` exists to express without pretending
          updates have stopped. */}
      {!isFinal && <FreshnessChip freshness={freshness} t={t} className="mb-4" quietWhenLive />}

      <OpensInto kind="bout" id={matchId}>
        <ScoreBoard
          match={match}
          summary={summary}
          lineups={lineups}
          eventSlug={eventSlug}
          armed={landed}
          shown={replay.shown}
        />
      </OpensInto>
      <OrdersReveal orders={orders} match={match} summary={summary} />
      <MatchWeaponsLines summary={summary} />
      <MatchEventFeed
        exchanges={exchanges}
        penalties={penalties}
        corrections={corrections}
        unread={unread}
        onRetry={() => void refreshLive()}
        protests={protests}
        match={match}
        summary={summary}
        redName={summary.redName || t('scoring.liveMatch.red')}
        blueName={summary.blueName || t('scoring.liveMatch.blue')}
        armed={landed}
        replay={replay}
      >
        <WhoScored
          matchId={matchId}
          match={match}
          live={liveSheet(exchanges, penalties, corrections)}
          initial={initialScorers}
          redName={summary.redName || t('scoring.liveMatch.red')}
          blueName={summary.blueName || t('scoring.liveMatch.blue')}
        />
      </MatchEventFeed>
      <BoutHeadToHead
        matchId={matchId}
        match={match}
        initial={initialHeadToHead}
        returnTo={sharePath}
      />
    </main>
  );
}
