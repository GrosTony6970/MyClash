'use client';

/**
 * PoolMatchesView — read-only matches table per pool, surfaced on the
 * public tournament page's new "Pool Matches" tab. Mirrors the admin
 * MatchesTab but without the mutation pickers (Apply-to widgets,
 * lice / referee dropdowns) — spectators only need to read.
 *
 * Columns: Round | Red fighter | Score | Score | Blue fighter |
 * Status | Lice. Per-match referee chips are intentionally NOT shown
 * here — those still surface on the Pool List card footer.
 *
 * Live updates: realtime on `exchanges` filtered by pool_id triggers
 * a refetch of the whole projection. Same pattern as StandingsView.
 */

import { useCallback, useEffect, useState, Fragment } from 'react';
import { scrollTo } from '@/lib/scroll-to';
import { useRouter } from 'next/navigation';
import {
  TournamentColorDot,
  isOwnSide,
  sideStyle,
  statusLabel,
  tintTextClassFor,
} from '@myclash/ui';
import {
  DEFAULT_SCORING_CONFIG,
  isLiveStatus,
  resolveMatchWinner,
  type TournamentSideColor,
} from '@myclash/types';
import { comparePoolBouts } from '@myclash/types/pool-bout-order';
import { knownBoardOf, type ListBoard } from '@myclash/types/screen-board';
import { formatInZone, localeToBcp47 } from '@myclash/time';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/me/ReadFailed';
import { boutPageHref } from '@/lib/bout-page';
import { useI18n } from '@myclash/next-i18n/client';
import type { PoolTier } from '@myclash/types/tournament-format';
import { poolNameWithTier } from '@/lib/pool-tier-name';
import { roundTitleAt } from './pool-sections';
import { matchesQuery } from './pool-matches-filter';

/**
 * One bout of the public Pool read (`publicPoolBoutSides`): a Fighter's or a team's. Its board
 * fields (`ListBoard`): the list prints a duel bout's duels won (call 37).
 */
export interface PoolMatch extends Pick<ListBoard, 'redRoundWins' | 'blueRoundWins' | 'duels'> {
  matchId: string;
  roundCode: string;
  status: string;
  scheduledAt: string | null;
  /** The Fighter's name, or the team's. */
  redFighterName: string | null;
  redClubAbbrev: string | null;
  /** Marks the reader's own bouts only; null on a team's side. */
  redRegistrationId: string | null;
  /** The side's key (`sideKey`): the Registration id or the team id; null while not known. */
  redSideId: string | null;
  /** A team side's colour name, for its chip; null on a Fighter's side. */
  redColour: string | null;
  redScore: number | null;
  blueFighterName: string | null;
  blueClubAbbrev: string | null;
  blueRegistrationId: string | null;
  blueSideId: string | null;
  blueColour: string | null;
  blueScore: number | null;
  /** The recorded winner's side key — what the table bolds. Authoritative over the two
   *  scores, which a forfeit or a `referee_decision` override can invert. */
  winnerSideId: string | null;
  liceName: string | null;
  liceColorHex: string | null;
}

/** Personal-space "YOU" chip marking the viewer's own row. */
function YouChip({ label }: { label: string }) {
  return (
    <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
      {label}
    </span>
  );
}

interface PoolWithMatches {
  poolId: string;
  poolName: string;
  /** Its pool round (0313); none reads as round 1. */
  round?: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  tier?: PoolTier | null;
  matches: PoolMatch[];
}

interface SideColors {
  red: TournamentSideColor;
  blue: TournamentSideColor;
}

export interface PublicPools {
  tournamentId: string;
  /** Configured fighter-side colour tokens (default red/blue), resolved to
   *  hex via `sideStyle` for the accent bar — matches the admin matches table. */
  sideColors: SideColors;
  /** Event IANA timezone — pool schedule times render in it. */
  timezone?: string;
  pools: PoolWithMatches[];
}

/** The pool's scheduled date/time = its earliest match start. */
function poolScheduledStart(pool: PoolWithMatches): string | null {
  const starts = pool.matches
    .map((m) => m.scheduledAt)
    .filter((v): v is string => Boolean(v))
    .sort();
  return starts[0] ?? null;
}

const DEFAULT_SIDE_COLORS: SideColors = { red: 'red', blue: 'blue' };

interface Props {
  eventSlug: string;
  tournamentSlug: string;
  /** Optional tournament brand color token for the section title. */
  colorToken?: string | null;
  /** The Tournament's Pools seat teams: the bout columns say "Team", even before a bout has a side. */
  teams: boolean;
  /** Personal space: mark the viewer's own row with a "YOU" chip. */
  highlightSideId?: string | null;
}

/** Pool id deep-linked from the Pool List tab (`#poolmatches/<poolId>`). */
function parseFocusPoolId(hash: string): string | null {
  const [base, sub] = hash.replace(/^#/, '').split('/');
  return base === 'poolmatches' && sub ? sub : null;
}

export function PoolMatchesView({
  eventSlug,
  tournamentSlug,
  colorToken,
  teams,
  highlightSideId,
}: Props) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [pools, setPools] = useState<PoolWithMatches[]>([]);
  const [sideColors, setSideColors] = useState<SideColors>(DEFAULT_SIDE_COLORS);
  const [timezone, setTimezone] = useState('Europe/Paris');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [query, setQuery] = useState('');
  // Pool deep-link focus: a pool card on the #pools tab links to
  // `#poolmatches/<poolId>`; we scroll to + briefly highlight that pool.
  // Lazy init reads the hash on mount; the hashchange listener (a callback,
  // not the effect body) handles later changes — keeps the effect side-effect
  // only (no setState-in-effect).
  const [focusPoolId, setFocusPoolId] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseFocusPoolId(window.location.hash),
  );

  const titleClass = colorToken ? tintTextClassFor(colorToken) : 'text-foreground';
  // Resolve the configured side-colour tokens to hex for the accent bars,
  // the same way the admin matches table does.
  const sideConfig = {
    ...DEFAULT_SCORING_CONFIG,
    display: { ...DEFAULT_SCORING_CONFIG.display, sideColors },
  };

  // `loading` starts true for the first paint; a realtime-driven refetch sets
  // it from here (an event callback) rather than in the effect body, so we
  // don't trip set-state-in-effect.
  const refresh = useCallback(() => {
    setLoading(true);
    setRefreshKey((k) => k + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    // Resolve the API base URL client-side: getPublicApiUrl() returns the
    // public NEXT_PUBLIC_API_URL in the browser. A server-passed prop
    // would carry the docker-internal http://api:4000, which is
    // unreachable from the browser (the bug that left this tab empty).
    const apiUrl = getPublicApiUrl();
    void fetch(
      `${apiUrl}/api/v1/events/${encodeURIComponent(eventSlug)}/tournaments/${encodeURIComponent(
        tournamentSlug,
      )}/pools-with-matches`,
      { cache: 'no-store', signal: controller.signal },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setFailed(!data);
        if (data) {
          const res = data as PublicPools;
          setPools(res.pools);
          if (res.sideColors) setSideColors(res.sideColors);
          if (res.timezone) setTimezone(res.timezone);
        }
      })
      .catch(() => {
        // The last-known pools stay on screen.
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [eventSlug, tournamentSlug, refreshKey]);

  // Realtime: any exchange on this tournament's pool matches
  // triggers a refetch. We subscribe by pool ids so the channel
  // doesn't drift across tournaments.
  // Single binding on `matches`: every exchange recomputes the match score
  // row, so this fires per hit. The old extra binding on `exchanges` filtered
  // by pool_id — a column exchanges doesn't have — errored the WHOLE channel
  // and killed this binding too. Flag-aware (disable_realtime kill-switch).
  const poolIds = pools.map((p) => p.poolId);
  useRealtimeWithFallback({
    channelName: `pool-matches-${tournamentSlug}`,
    table: 'matches',
    filter: `pool_id=in.(${poolIds.join(',')})`,
    enabled: poolIds.length > 0,
    onEvent: refresh,
    onFallbackPoll: refresh,
  });

  // A click from the Pool List tab changes the hash — update the focus.
  useEffect(() => {
    const onHash = () => setFocusPoolId(parseFocusPoolId(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Scroll the focused pool into view + briefly highlight it. DOM-only (no
  // React state) so this is a pure side effect; rAF defers the scroll until
  // the (previously hidden) tab panel is laid out. The transient ring uses an
  // inline box-shadow so it can't be purged from the Tailwind build.
  useEffect(() => {
    if (!focusPoolId || pools.length === 0) return;
    const el = document.getElementById(`pool-${focusPoolId}`);
    if (!el) return;
    const raf = requestAnimationFrame(() => scrollTo(el, { block: 'start' }));
    el.style.boxShadow = '0 0 0 2px #f59e0b, 0 0 0 6px rgba(245,158,11,0.25)';
    const timer = setTimeout(() => {
      el.style.boxShadow = '';
    }, 2000);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      el.style.boxShadow = '';
    };
  }, [focusPoolId, pools]);

  if (loading && pools.length === 0) {
    return <p className="text-sm italic text-muted">{t('publicApp.tournament.loading')}</p>;
  }
  if (pools.length === 0 && failed)
    return <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={refresh} />;
  if (pools.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
        {t('publicApp.tournament.poolMatchesEmpty')}
      </p>
    );
  }

  // Sort each pool's matches by bout number (M1, M2, … M10) then apply the
  // search filter. When a query is active, drop pools left with no
  // matching rows so the results collapse to what's relevant.
  const q = query.trim();
  const displayPools = pools
    .map((pool) => ({
      ...pool,
      matches: [...pool.matches]
        .sort((a, b) => comparePoolBouts(a.roundCode, b.roundCode))
        // By the state as the row says it, in the reader's language.
        .filter((m) => matchesQuery({ ...m, status: statusLabel('match', m.status, t) }, query)),
    }))
    .filter((pool) => (q ? pool.matches.length > 0 : true));

  return (
    <div className="flex flex-col gap-6">
      <input
        aria-label={t('publicApp.tournament.poolMatchesSearch')}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('publicApp.tournament.poolMatchesSearch')}
        className="w-full rounded-lg border border-border bg-surface px-4 py-2 text-sm text-foreground placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30"
      />

      {q && displayPools.length === 0 && (
        <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
          {t('publicApp.tournament.poolMatchesNoResults')}
        </p>
      )}

      {displayPools.map((pool, index) => (
        <Fragment key={pool.poolId}>
          {roundTitleAt(displayPools, index) !== null && (
            <h2 className="font-display text-xl font-semibold text-foreground">
              {t('publicApp.tournament.roundTitle', { round: roundTitleAt(displayPools, index)! })}
            </h2>
          )}
          <article
            id={`pool-${pool.poolId}`}
            className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm transition-shadow"
          >
            <header className="flex items-baseline justify-between gap-3 border-b border-border px-4 py-3">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <h3 className={`font-display text-lg font-semibold sm:text-xl ${titleClass}`}>
                  {poolNameWithTier(pool.poolName, pool.tier, t)}
                </h3>
                {(() => {
                  const start = poolScheduledStart(pool);
                  return start ? (
                    <span className="text-xs font-medium text-muted">
                      {formatInZone(
                        start,
                        timezone,
                        {
                          weekday: 'short',
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        },
                        localeToBcp47(locale),
                      )}
                    </span>
                  ) : null;
                })()}
              </div>
              <span className="shrink-0 text-xs uppercase tracking-wider text-muted">
                {t('publicApp.tournament.poolMatchesCount', { count: pool.matches.length })}
              </span>
            </header>
            {pool.matches.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm italic text-muted">
                {t('publicApp.tournament.poolMatchesNoMatchesYet')}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border bg-background text-left text-xs uppercase tracking-wider text-muted">
                    <tr>
                      <th className="w-32 px-4 py-2">
                        {t('publicApp.tournament.poolMatches.colRound')}
                      </th>
                      <th className="px-4 py-2">
                        {teams
                          ? t('publicApp.tournament.poolMatches.colTeam1')
                          : t('publicApp.tournament.poolMatches.colFighter1')}
                      </th>
                      <th className="w-12 px-2 py-2 text-center">
                        {t('publicApp.tournament.poolMatches.colPts')}
                      </th>
                      <th className="w-12 px-2 py-2 text-center">
                        {t('publicApp.tournament.poolMatches.colPts')}
                      </th>
                      <th className="px-4 py-2">
                        {teams
                          ? t('publicApp.tournament.poolMatches.colTeam2')
                          : t('publicApp.tournament.poolMatches.colFighter2')}
                      </th>
                      <th className="w-24 px-4 py-2">
                        {t('publicApp.tournament.poolMatches.colStatus')}
                      </th>
                      <th className="w-32 px-4 py-2">
                        {t('publicApp.tournament.poolMatches.colLice')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pool.matches.map((m) => {
                      // Carry where "back" leads so the match page can return the
                      // spectator to this exact pool-matches tab.
                      const returnTo = `/e/${eventSlug}/t/${tournamentSlug}#poolmatches`;
                      const openMatch = () =>
                        router.push(boutPageHref(eventSlug, m.matchId, returnTo));
                      // By side key: a team bout's sides have no Registration.
                      const winner = resolveMatchWinner({
                        status: m.status,
                        winnerSideId: m.winnerSideId,
                        redSideId: m.redSideId,
                        blueSideId: m.blueSideId,
                      });
                      const redIsYou = isOwnSide(m.redSideId, highlightSideId);
                      const blueIsYou = isOwnSide(m.blueSideId, highlightSideId);
                      const youRow = redIsYou || blueIsYou;
                      // A list, not a live surface: a duel bout prints its duels won (call 37).
                      const board = knownBoardOf(m);
                      return (
                        <tr
                          key={m.matchId}
                          role="link"
                          tabIndex={0}
                          onClick={openMatch}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openMatch();
                            }
                          }}
                          className={[
                            'cursor-pointer border-b border-border last:border-0 focus:outline-none',
                            // Tint the viewer's own row so the highlight is as
                            // obvious as the standings/bracket tabs.
                            youRow
                              ? 'bg-accent/5 hover:bg-accent/10 focus:bg-accent/10'
                              : 'hover:bg-background focus:bg-background',
                          ].join(' ')}
                        >
                          <td className="px-4 py-2 font-mono text-xs text-foreground-secondary">
                            {m.roundCode}
                          </td>
                          <td className="px-4 py-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-6 w-1 shrink-0 rounded"
                                style={{ backgroundColor: sideStyle(sideConfig, 'red').border }}
                                aria-hidden="true"
                              />
                              <TournamentColorDot color={m.redColour} size="em" />
                              <span
                                className={
                                  redIsYou
                                    ? 'font-bold text-accent'
                                    : winner === 'red'
                                      ? 'font-bold text-foreground'
                                      : 'font-medium text-foreground'
                                }
                              >
                                {m.redFighterName ?? t('common.toBeDecided')}
                              </span>
                              {redIsYou && <YouChip label={t('publicApp.me.hub.youChip')} />}
                              {m.redClubAbbrev && (
                                <span className="max-w-[10rem] truncate rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                                  {m.redClubAbbrev}
                                </span>
                              )}
                            </span>
                          </td>
                          <td
                            className={`px-2 py-2 text-center font-mono ${
                              winner === 'red' ? 'font-bold text-foreground' : ''
                            }`}
                          >
                            {board?.red ?? '—'}
                          </td>
                          <td
                            className={`px-2 py-2 text-center font-mono ${
                              winner === 'blue' ? 'font-bold text-foreground' : ''
                            }`}
                          >
                            {board?.blue ?? '—'}
                          </td>
                          <td className="px-4 py-2">
                            <span className="flex min-w-0 items-center gap-2">
                              <span
                                className="h-6 w-1 shrink-0 rounded"
                                style={{ backgroundColor: sideStyle(sideConfig, 'blue').border }}
                                aria-hidden="true"
                              />
                              <TournamentColorDot color={m.blueColour} size="em" />
                              <span
                                className={
                                  blueIsYou
                                    ? 'font-bold text-accent'
                                    : winner === 'blue'
                                      ? 'font-bold text-foreground'
                                      : 'font-medium text-foreground'
                                }
                              >
                                {m.blueFighterName ?? t('common.toBeDecided')}
                              </span>
                              {blueIsYou && <YouChip label={t('publicApp.me.hub.youChip')} />}
                              {m.blueClubAbbrev && (
                                <span className="max-w-[10rem] truncate rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                                  {m.blueClubAbbrev}
                                </span>
                              )}
                            </span>
                          </td>
                          <td className="px-4 py-2">
                            <StatusPill status={m.status} />
                          </td>
                          <td className="px-4 py-2">
                            {m.liceName ? (
                              <span className="inline-flex items-center gap-1.5">
                                {m.liceColorHex && (
                                  <span
                                    aria-hidden="true"
                                    className="h-2 w-2 rounded-full"
                                    style={{ backgroundColor: m.liceColorHex }}
                                  />
                                )}
                                <span className="text-xs text-foreground-secondary">
                                  {m.liceName}
                                </span>
                              </span>
                            ) : (
                              <span className="text-xs italic text-muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        </Fragment>
      ))}
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const { t } = useI18n();
  const classes =
    status === 'completed'
      ? 'bg-success/10 text-success'
      : isLiveStatus(status)
        ? 'bg-warning/10 text-warning'
        : 'bg-border text-foreground-secondary';
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${classes}`}>
      {statusLabel('match', status, t)}
    </span>
  );
}
