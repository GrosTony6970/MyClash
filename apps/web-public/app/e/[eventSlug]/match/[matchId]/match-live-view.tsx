'use client';

import { useCallback, useState } from 'react';
import { FreshnessChip, ScoreNumeral, TeamChip, sideColorsFor, statusLabelKey } from '@myclash/ui';
import { apiRequest, fetchRenewingLogin } from '@myclash/api-client';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { getPublicApiUrl } from '@/lib/api-url';
import { useRealtimeDisabled } from '@/lib/supabase-browser';
import { BackLink } from '@/components/BackLink';
import { ShareButton } from '@/components/ShareButton';
import { OpensInto } from '@/components/OpensInto';
import { useI18n } from '@myclash/next-i18n/client';
import { resolveMatchWinner } from '@myclash/types';
import { liveBoardOf, scoreIdentityOf } from '@myclash/types/screen-board';
import { onPisteOf, type LineupRow } from '@myclash/types/lineups';
import { onPisteLabel } from '@myclash/ui/on-piste';
import type { BoutScorers } from '@myclash/types/public-team';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { useMatchLiveChannel } from './use-match-live-channel';
import { useMatchOrders } from './use-match-orders';
import { useReadUntilCome, useUnreadFeed } from './use-unread-feed';
import { OrdersReveal } from './orders-reveal';
import { MatchWeaponsLines } from './match-weapons';
import { MatchEventFeed } from './match-event-feed';
import { BoutHeadToHead } from './match-head-to-head';
import { SeriesBreak, SeriesCounter } from './series-lines';
import { SideLabel, teamHref } from './side-label';
import { WhoScored } from './who-scored';
import { liveSheet } from './who-scored-read';
import {
  mapMatchRow,
  summaryPlanOf,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchRow,
  type MatchSummary,
} from './match-row';

// ── Sub-components ───────────────────────────────────────────────────────────

function ScoreBoard({
  match,
  summary,
  lineups,
  eventSlug,
  armed,
}: {
  match: MatchRow;
  summary: MatchSummary;
  lineups: LineupRow[];
  eventSlug: string;
  /** The page's first read has landed: a score that changes ticks. */
  armed: boolean;
}) {
  const { t, locale } = useI18n();
  // Who is on for a team side (slice 2b, call 10). Nothing on a Fighter's side, nor before the
  // team's first line-up: a hidden bout read by a viewer who may not see it reads no line-up.
  // Nothing once the bout is completed or voided either: nobody is on the piste then.
  const ended = match.status === 'completed' || match.status === 'voided';
  const onPiste = (teamId: string | null) => {
    const on = teamId && !ended ? onPisteOf(lineups, teamId) : null;
    return on && t('scoring.onPiste.line', { who: onPisteLabel(on, t) });
  };
  // The organiser's configured side colours, not a generic red/blue: a
  // tournament run white-vs-black must read white-vs-black here too, exactly as
  // it already does on the pad and the projector. `legibleOn` keeps the white
  // and black tokens from vanishing into this light page.
  const colors = sideColorsFor(summary.scoringConfig, 'light');

  // By side key: a team bout's winner is its team, and a forfeit can win on the lower score.
  const winner = resolveMatchWinner({
    status: match.status,
    winnerSideId: match.winnerSideId,
    redSideId: match.redSideId,
    blueSideId: match.blueSideId,
  });
  const winnerName = winner === 'red' ? summary.redName : winner === 'blue' ? summary.blueName : '';
  const winnerColour =
    winner === 'red' ? summary.redColour : winner === 'blue' ? summary.blueColour : null;
  // The bout's code (`LSW-P4-M1`), never its stored label (`L1-PD-M01`): the
  // stored one is an internal sort key a visitor cannot read. Empty when the
  // summary could not be read, and then no line is drawn.
  const label = summary.roundCode;
  // The main board is a live surface (call 44): a running duel bout shows its open duel's points
  // (the pill above says which duel), a completed one its duels won. Any other bout: its score.
  const plan = summaryPlanOf(summary);
  const board = liveBoardOf({ ...match, duels: plan.duels, duelCount: plan.rounds });
  const scoreIdentity = scoreIdentityOf(match.id, board);

  // Score emphasis: when there's a winner, the loser's score drops to the muted ink and the
  // winner keeps the side colour; otherwise both keep it. The loser was the side colour at 40%,
  // 1.8:1 to 2.6:1 (known-deviations D29).
  const isLoser = (side: 'red' | 'blue') => !!winner && winner !== side;
  const scoreClass = (side: 'red' | 'blue') => {
    if (!winner) return '';
    return winner === side ? 'font-black' : 'text-muted';
  };
  const scoreStyle = (side: 'red' | 'blue') => ({
    color: side === 'red' ? colors.red : colors.blue,
  });
  const bigScoreStyle = (side: 'red' | 'blue') => (isLoser(side) ? undefined : scoreStyle(side));

  const fmtTime = (iso: string | null) =>
    formatInZone(
      iso,
      summary.eventTimezone,
      { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' },
      localeToBcp47(locale),
    );

  return (
    <div className="rounded-xl border border-border bg-surface p-6 shadow-sm">
      {label && (
        <p className="mb-3 text-center text-xs font-medium tracking-widest text-muted uppercase">
          {label}
        </p>
      )}

      <SeriesCounter match={match} summary={summary} colors={colors} />

      <div className="flex items-start justify-between gap-4">
        {/* Red side */}
        <div className="flex flex-1 flex-col items-center gap-1 text-center">
          <ScoreNumeral
            value={board.red}
            identity={scoreIdentity}
            armed={armed}
            className={`text-6xl font-bold tabular-nums ${scoreClass('red')}`}
            style={bigScoreStyle('red')}
          />
          <SideLabel
            name={summary.redName || t('scoring.liveMatch.red')}
            href={teamHref(eventSlug, summary, 'red')}
            club={summary.redClub}
            colour={summary.redColour}
            logoUrl={summary.redLogoUrl}
            onPiste={onPiste(match.redTeamId)}
          />
        </div>

        {/* Divider */}
        <span className="mt-8 text-3xl font-light text-muted">–</span>

        {/* Blue side */}
        <div className="flex flex-1 flex-col items-center gap-1 text-center">
          <ScoreNumeral
            value={board.blue}
            identity={scoreIdentity}
            armed={armed}
            className={`text-6xl font-bold tabular-nums ${scoreClass('blue')}`}
            style={bigScoreStyle('blue')}
          />
          <SideLabel
            name={summary.blueName || t('scoring.liveMatch.blue')}
            href={teamHref(eventSlug, summary, 'blue')}
            club={summary.blueClub}
            colour={summary.blueColour}
            logoUrl={summary.blueLogoUrl}
            onPiste={onPiste(match.blueTeamId)}
          />
        </div>
      </div>

      {/* Meta: winner, start/end, referee, status */}
      <div className="mt-5 flex flex-col items-center gap-1 border-t border-border pt-4 text-center">
        <SeriesBreak match={match} summary={summary} />
        {winnerName && (
          <p className="text-lg font-black text-foreground">
            🏆 <TeamChip colour={winnerColour} />
            {winnerName}
          </p>
        )}
        {(match.startedAt || match.endedAt) && (
          <p className="text-xs text-muted">
            {match.startedAt && `${t('scoring.liveMatch.started')} ${fmtTime(match.startedAt)}`}
            {match.startedAt && match.endedAt && ' · '}
            {match.endedAt && `${t('scoring.liveMatch.ended')} ${fmtTime(match.endedAt)}`}
          </p>
        )}
        {summary.referees.length > 0 && (
          <p className="text-xs text-muted">
            {t('scoring.liveMatch.referee')}: {summary.referees.join(', ')}
          </p>
        )}
        <span className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted">
          {t(statusLabelKey('match', match.status))}
        </span>
      </div>
    </div>
  );
}

// ── Main client component ────────────────────────────────────────────────────

interface Props {
  matchId: string;
  /** For the team links (`teamHref`). */
  eventSlug: string;
  initialMatch: MatchRow;
  /** "Who scored", as the server read it for a completed team bout (`WhoScored`); else null. */
  initialScorers: BoutScorers | null;
  initialSummary: MatchSummary;
  /** Null, here and for the cards: the server could not read them. */
  initialExchanges: ExchangeRow[] | null;
  initialPenalties: MatchPenaltyRow[] | null;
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
  const [summary, setSummary] = useState<MatchSummary>(initialSummary);
  const [exchanges, setExchanges] = useState<ExchangeRow[]>(initialExchanges ?? []);
  const [penalties, setPenalties] = useState<MatchPenaltyRow[]>(initialPenalties ?? []);
  const { unread, came } = useUnreadFeed({ hits: initialExchanges, cards: initialPenalties });
  const [protests, setProtests] = useState<MatchProtest[]>(initialProtests);
  const [lineups, setLineups] = useState<LineupRow[]>(initialLineups);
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
   * mid-bout, and leaving it out takes the fallback poll from five requests to
   * four — see FALLBACK_POLL_MS for why that margin matters at a venue, where
   * every phone shares one public IP. Who is on the piste is a fifth read, on a
   * team bout only: a Fighter's bout stays at four.
   *
   * Says whether the score and the Exchanges were read: a poll that failed is no update.
   */
  const refreshLive = useCallback(async () => {
    try {
      const [matchRes, exRes, penaltyRes, protestRes] = await Promise.all([
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}`, { credentials: 'include' }),
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}/exchanges`, {
          credentials: 'include',
        }),
        fetchRenewingLogin(apiUrl, `/api/v1/matches/${matchId}/penalties`, {
          credentials: 'include',
        }),
        apiRequest<MatchProtest[]>(apiUrl, `/api/v1/matches/${matchId}/protests`),
        teamBout && refreshLineups(),
      ]);
      if (matchRes.ok) setMatch(mapMatchRow((await matchRes.json()) as Record<string, unknown>));
      if (exRes.ok) setExchanges((await exRes.json()) as ExchangeRow[]);
      if (penaltyRes.ok) setPenalties((await penaltyRes.json()) as MatchPenaltyRow[]);
      if (protestRes.ok) setProtests(protestRes.data);
      came(exRes.ok, penaltyRes.ok);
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
          if (res.ok) setSummary((await res.json()) as MatchSummary);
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
        />
      </OpensInto>
      <OrdersReveal orders={orders} match={match} summary={summary} />
      <MatchWeaponsLines summary={summary} />
      <WhoScored
        matchId={matchId}
        match={match}
        live={liveSheet(exchanges, penalties)}
        initial={initialScorers}
        redName={summary.redName || t('scoring.liveMatch.red')}
        blueName={summary.blueName || t('scoring.liveMatch.blue')}
      />
      <MatchEventFeed
        exchanges={exchanges}
        penalties={penalties}
        unread={unread}
        onRetry={() => void refreshLive()}
        protests={protests}
        match={match}
        summary={summary}
        redName={summary.redName || t('scoring.liveMatch.red')}
        blueName={summary.blueName || t('scoring.liveMatch.blue')}
        armed={landed}
      />
      <BoutHeadToHead
        matchId={matchId}
        match={match}
        initial={initialHeadToHead}
        returnTo={sharePath}
      />
    </main>
  );
}
