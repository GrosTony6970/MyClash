'use client';

/**
 * StandingsView — Overall / Per pool sub-tabs for the public tournament
 * standings tab. Mirrors the admin pattern (hash mode + segmented
 * toggle), but read-only and themed by the tournament color.
 *
 * Default landing is `#standings` → Overall (one table with every
 * fighter, ranked across the whole tournament's pool phase). The
 * second toggle `#standings-by-pool` renders one card per pool,
 * reusing the existing public `StandingsTable` component verbatim.
 *
 * The Overall payload comes from the existing public-ready endpoint
 * `GET /api/v1/tournaments/:tournamentId/pool-standings?mode=overall`.
 * Live updates: realtime on `exchanges` filtered to the tournament
 * triggers a refetch.
 */

import { fetchRenewingLogin } from '@myclash/api-client';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import {
  TournamentColorDot,
  accentClassFor,
  accentInkClassFor,
  isOwnSide,
  standingsColumnLabel,
  cutLineLabelKey,
  cutMarks,
  CutLineRow,
  linesAt,
  useGlide,
} from '@myclash/ui';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/me/ReadFailed';
import { poolNameWithTier } from '@/lib/pool-tier-name';
import { HEAD_LINE, ROW_LINE, StandingsTable, tableOfPool } from './StandingsTable';
import { InBracketMark } from '../../_components/InBracketMark';
import { SelfRowFocus } from './SelfRowFocus';
import type { TeamHrefs } from '../../_components/team-link';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import type { Pool } from './tournament-data';
import type { OverallColumn, OverallStandings } from './tournament-data';
import type { FirstStandings } from './tournament-standings';
import { TeamOutBadge } from '../../_components/TeamOutBadge';

type Mode = 'overall' | 'by-pool';

/** Render a stat cell, applying the column's fixed decimal places when set. */
function formatStat(c: OverallColumn, value: unknown): string {
  if (value == null || value === '') return '—';
  if (c.decimals != null) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n)) return n.toFixed(c.decimals);
  }
  return String(value);
}

interface Props {
  tournamentId: string;
  pools: Pool[];
  /** Both tables as the page brought them, shown until the browser reads them. None in the personal space. */
  first?: FirstStandings | null;
  /**
   * The entrants the bracket seats (ruling 1390), read once with the page (Call 15): each one's
   * row is marked "In the bracket", overall and in each Pool's table. A fill made while the page
   * is open shows at the next load. None: no mark.
   */
  seatedEntrantIds?: readonly string[];
  /** Optional tournament brand color token for the active toggle pill. */
  colorToken?: string | null;
  /**
   * Whether the Tournament's entrants are teams (`tournament.entrantKind === 'team'`): every table
   * heads its name column Team, then. Never guessed from the rows: an empty Pool has none.
   */
  teams: boolean;
  /** Personal space: mark the viewer's own row with a "YOU" chip. */
  highlightSideId?: string | null;
  /**
   * Each team's page by its side key, for the Pools' tables (A7). The overall table names a side
   * inside the button that opens its line: a link there would sit in a button.
   */
  teamHrefs?: TeamHrefs;
}

/** Personal-space "YOU" chip marking the viewer's own row. */
function YouChip({ label }: { label: string }) {
  return (
    <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
      {label}
    </span>
  );
}

function readHashMode(): Mode {
  if (typeof window === 'undefined') return 'overall';
  const hash = window.location.hash.replace('#', '');
  return hash === 'standings-by-pool' ? 'by-pool' : 'overall';
}

/** Subscribe a useSyncExternalStore consumer to URL-hash changes. */
function subscribeHash(onStoreChange: () => void): () => void {
  window.addEventListener('hashchange', onStoreChange);
  return () => window.removeEventListener('hashchange', onStoreChange);
}

export function StandingsView({
  tournamentId,
  pools,
  first,
  seatedEntrantIds,
  colorToken,
  teams,
  highlightSideId,
  teamHrefs,
}: Props) {
  const { t } = useI18n();
  const seated: ReadonlySet<string> = new Set(seatedEntrantIds);

  // Mode is derived from the URL hash via useSyncExternalStore — the
  // SSR-safe, lint-clean way to read an external mutable source. The server
  // snapshot is always 'overall' (matches the SSR HTML); after hydration the
  // client snapshot reads the real hash, so there's no hydration mismatch AND
  // no setState-in-effect (which the old mount effect tripped).
  const mode = useSyncExternalStore(subscribeHash, readHashMode, () => 'overall');
  const [overall, setOverall] = useState<OverallStandings | null>(first?.overall ?? null);
  const [landed, setLanded] = useState(false);
  // The overall table is shown anew when a reader comes back to it, over what it held then.
  if (landed && mode !== 'overall') setLanded(false);
  const [failed, setFailed] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  // Active toggle pill matches the tournament's brand color. Falls
  // back to red-800 for tournaments without one (preserves the
  // legacy look).
  const activePillClass = colorToken
    ? `${accentClassFor(colorToken)} ${accentInkClassFor(colorToken)}`
    : 'bg-accent text-accent-foreground';

  // Fetch overall standings when the mode is `overall` (or on refresh).
  useEffect(() => {
    if (mode !== 'overall') return;
    const controller = new AbortController();
    // Resolve client-side: getPublicApiUrl() returns the browser-reachable
    // public URL. A server-passed prop would be the docker-internal
    // host, unreachable from the browser.
    const apiUrl = getPublicApiUrl();
    void fetchRenewingLogin(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/pool-standings?mode=overall`,
      {
        cache: 'no-store',
        credentials: 'include',
        signal: controller.signal,
      },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setFailed(!data);
        if (!data) return;
        setOverall(data as OverallStandings);
        setLanded(true);
      })
      .catch(() => {
        // The last table stays on screen: old data is better than none on a spectator page.
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [tournamentId, mode, refreshKey]);

  // Realtime refresh: subscribe to `exchanges` scoped to the
  // tournament's pool ids. Per-pool StandingsTable instances have
  // their own subscriptions for the by-pool view; this hook drives
  // refetch for the overall table only.
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  // `matches` (not `exchanges`): every exchange recomputes the match score
  // row, and exchanges has no pool_id — an invalid filter column errors the
  // channel join and standings never live-refresh. Flag-aware (kill-switch).
  const poolIds = pools.map((p) => p.id);
  useRealtimeWithFallback({
    channelName: `pool-standings-overall-${tournamentId}`,
    table: 'matches',
    filter: `pool_id=in.(${poolIds.join(',')})`,
    enabled: poolIds.length > 0,
    onEvent: refresh,
    onFallbackPoll: refresh,
  });

  function selectMode(next: Mode) {
    // Writing the hash fires `hashchange`, which the useSyncExternalStore
    // subscription picks up → `mode` re-derives. No explicit setState needed.
    if (typeof window !== 'undefined') {
      window.location.hash = next === 'overall' ? '#standings' : '#standings-by-pool';
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Personal space: scroll the viewer's own row into view on landing. */}
      <SelfRowFocus panelId="panel-standings" active={!!highlightSideId} />
      <div className="inline-flex w-fit gap-1 rounded-md border border-border bg-surface p-1">
        <button
          type="button"
          onClick={() => selectMode('overall')}
          className={`rounded px-3 py-1 text-sm font-medium transition-colors ${
            mode === 'overall' ? activePillClass : 'text-foreground-secondary hover:bg-background'
          }`}
        >
          {t('publicApp.tournament.standings.modeOverall')}
        </button>
        <button
          type="button"
          onClick={() => selectMode('by-pool')}
          className={`rounded px-3 py-1 text-sm font-medium transition-colors ${
            mode === 'by-pool' ? activePillClass : 'text-foreground-secondary hover:bg-background'
          }`}
        >
          {t('publicApp.tournament.standings.modeByPool')}
        </button>
      </div>

      {mode === 'overall' && !overall && failed ? (
        <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={refresh} />
      ) : mode === 'overall' ? (
        <OverallTable
          data={overall}
          armed={landed}
          seated={seated}
          teams={teams}
          highlightSideId={highlightSideId}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {pools.map((pool) => {
            const table = tableOfPool(first?.byPool, pool.id);
            return (
              <StandingsTable
                key={pool.id}
                poolId={pool.id}
                poolName={poolNameWithTier(pool.name, pool.tier, t)}
                initialStandings={table?.rows ?? []}
                initialLine={table?.line}
                tournamentId={tournamentId}
                teams={teams}
                highlightSideId={highlightSideId}
                teamHrefs={teamHrefs}
                seated={seated}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The one-line explanation of why a fighter sits where they do. */
// Takes the translator: this runs at module scope, where no hook can be
// called, and the module-level `t` is permanently English.
function derivationSentence(
  t: Translator,
  data: OverallStandings,
  row: PoolStandingsRow,
  idx: number,
): string {
  if (idx === 0) return t('publicApp.tournament.standings.derivationLeader');
  const aboveName = data.rows[idx - 1]?.displayName ?? '';
  const dt = row.decidingTiebreak;
  if (!dt) return t('publicApp.tournament.standings.derivationTied', { name: aboveName });
  const column = data.columns.find((c) => c.key === dt.key);
  const criterion = standingsColumnLabel(column ?? { key: dt.key, label: dt.key }, t);
  return t('publicApp.tournament.standings.derivationBelow', {
    name: aboveName,
    criterion,
    // As the table prints them: "1.125" beside a "1.1250" read as two scores.
    mine: column ? formatStat(column, dt.mine) : String(dt.mine),
    theirs: column ? formatStat(column, dt.theirs) : String(dt.theirs),
  });
}

function OverallTable({
  data,
  armed,
  seated,
  teams,
  highlightSideId,
}: {
  data: OverallStandings | null;
  /** A first read has landed: from the next one on, a row that changes place glides to it. */
  armed: boolean;
  seated: ReadonlySet<string>;
  teams: boolean;
  highlightSideId?: string | null;
}) {
  const { t } = useI18n();

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const body = useRef<HTMLTableSectionElement>(null);
  const order = (data?.rows ?? []).flatMap(({ entrantId }) =>
    expanded.has(entrantId) ? [entrantId, `${entrantId}:detail`] : [entrantId],
  );
  useGlide(body, order, { armed, onSetChange: 'still' });
  if (!data) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
        {t('publicApp.tournament.loading')}
      </p>
    );
  }
  if (data.rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border bg-background p-6 text-center text-sm text-muted">
        {t('publicApp.tournament.standings.emptyOverall')}
      </p>
    );
  }
  // Score column moves first and is highlighted — mirrors the admin standings,
  // where the ranking score is the headline stat.
  const orderedColumns = [
    ...data.columns.filter((c) => c.key === 'score'),
    ...data.columns.filter((c) => c.key !== 'score'),
  ];
  const at = linesAt(data.rows, cutMarks(data.cut, { scope: 'overall' }, true));
  // The lines under a row (-1: above the first), each with its words (S2 part 3: one per level).
  const linesUnder = (index: number) =>
    (at.get(index) ?? []).map((mark) => (
      <CutLineRow
        key={mark.into}
        dense
        span={2 + orderedColumns.length}
        label={t(cutLineLabelKey(mark.into), { round: (data.cut?.round ?? 1) + 1 })}
        note={mark.final ? null : t('common.standingsCut.notFinal')}
      />
    ));
  return (
    <div className="overflow-x-auto overflow-y-hidden rounded-xl border border-border bg-surface shadow-sm">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead className="bg-background text-left text-xs uppercase tracking-wide text-muted">
          <tr className={at.has(-1) ? '' : HEAD_LINE}>
            <th className="w-12 px-3 py-2 text-center font-semibold">#</th>
            <th className="px-3 py-2 text-left font-semibold">
              {teams
                ? t('publicApp.tournament.standings.colTeam')
                : t('publicApp.tournament.standings.colFighter')}
            </th>
            {orderedColumns.map((c) => (
              <th
                key={c.key}
                className={
                  c.key === 'score'
                    ? 'bg-accent/10 px-3 py-2 text-center text-sm font-bold normal-case tracking-normal text-accent'
                    : 'px-2 py-2 text-right font-semibold'
                }
              >
                {standingsColumnLabel(c, t)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={body}>
          {linesUnder(-1)}
          {data.rows.map((row, idx) => {
            const isYou = isOwnSide(row.entrantId, highlightSideId);
            const isExpanded = expanded.has(row.entrantId);
            return (
              <Fragment key={row.entrantId}>
                <tr
                  data-glide-id={row.entrantId}
                  data-self-row={isYou ? '' : undefined}
                  className={[
                    isExpanded || at.has(idx) ? '' : ROW_LINE,
                    isYou ? 'bg-accent/5' : '',
                    idx === 0 ? 'text-foreground' : 'text-foreground-secondary',
                  ].join(' ')}
                >
                  <td className="px-3 py-2 text-center font-mono tabular-nums">{row.rank}</td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => toggle(row.entrantId)}
                      aria-expanded={isExpanded}
                      className="flex w-full items-center gap-1.5 text-left"
                    >
                      <svg
                        aria-hidden="true"
                        viewBox="0 0 12 12"
                        fill="currentColor"
                        className={`h-2.5 w-2.5 shrink-0 text-muted transition-transform ${
                          isExpanded ? 'rotate-90' : ''
                        }`}
                      >
                        <path d="M4 2l4 4-4 4z" />
                      </svg>
                      <span className="min-w-0">
                        <span
                          className={[
                            'flex items-center gap-1 font-medium leading-tight',
                            isYou ? 'font-bold text-accent' : 'text-foreground',
                          ].join(' ')}
                        >
                          {/* A team's colour chip by its name (call 6); a Fighter has none. */}
                          <TournamentColorDot color={row.colour} size="em" />
                          <span className="truncate">{row.displayName}</span>
                          {/* An out team keeps its row, marked (ruling 1348); a Fighter's is as it was. */}
                          <TeamOutBadge outStatus={row.outStatus} t={t} inFlexGap />
                          {seated.has(row.entrantId) && <InBracketMark t={t} />}
                          {isYou && <YouChip label={t('publicApp.me.hub.youChip')} />}
                        </span>
                        {row.club && (
                          <span className="block text-xs text-muted">
                            {row.club.abbreviation ?? row.club.name}
                          </span>
                        )}
                      </span>
                      {/* Keeps the fighter's name + club as the button's accessible
                          name (an aria-label would override them); appends the action. */}
                      <span className="sr-only">
                        {t('publicApp.tournament.standings.derivationToggle')}
                      </span>
                    </button>
                  </td>
                  {orderedColumns.map((c) => (
                    <td
                      key={c.key}
                      className={
                        c.key === 'score'
                          ? 'bg-accent/5 px-3 py-2 text-center font-mono text-base font-bold tabular-nums text-foreground'
                          : 'px-2 py-2 text-right font-mono tabular-nums'
                      }
                    >
                      {formatStat(c, row.stats[c.key])}
                    </td>
                  ))}
                </tr>
                {isExpanded && (
                  <tr
                    data-glide-id={`${row.entrantId}:detail`}
                    className={at.has(idx) ? '' : ROW_LINE}
                  >
                    <td colSpan={2 + orderedColumns.length} className="px-4 pb-3 pt-0.5">
                      <div className="flex flex-col gap-1 text-xs text-foreground-secondary">
                        <p>{derivationSentence(t, data, row, idx)}</p>
                        {data.ruleset?.scoreFormula && (
                          <p className="font-mono text-[11px] text-muted">
                            {t('publicApp.tournament.standings.derivationFormula', {
                              formula: data.ruleset.scoreFormula,
                            })}
                          </p>
                        )}
                        {data.ruleset?.label && (
                          <p className="text-[11px] text-muted">
                            {t('publicApp.tournament.standings.derivationScoredBy', {
                              ruleset: data.ruleset.label,
                            })}
                          </p>
                        )}
                        {data.ruleset?.contentFingerprint && (
                          <p className="font-mono text-[11px] text-muted">
                            {t('publicApp.tournament.standings.derivationFingerprint', {
                              fingerprint: data.ruleset.contentFingerprint,
                            })}
                          </p>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {linesUnder(idx)}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
