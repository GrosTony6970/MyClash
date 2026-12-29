'use client';

import { useI18n } from '@myclash/next-i18n/client';
import {
  CsvExportMenu,
  CutLineRow,
  cutLineLabelKey,
  cutMarks,
  linesAt,
  StatusBadge,
  standingsColumnLabel,
  statusLabel,
  TournamentColorDot,
} from '@myclash/ui';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { StandingsHeaderCell } from '@/components/standings/StandingsHeaderCell';
import { useStandingsView } from '@/components/standings/useStandingsView';
import { getColumnHelp } from '@/components/standings/columnHelp';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { downloadCsv } from '@/lib/csv-file';
import { csvFile, type CsvFormat } from '@myclash/types';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import type { PoolTier } from '@myclash/types/tournament-format';
import { poolWithTier } from '@/lib/pool-round-label';
import { teamOutStatusOf } from '@myclash/types/team-out';
import { TeamOutBadge } from '../../teams/_components/TeamOutBadge';

const apiUrl = getPublicApiUrl();

interface StandingsColumn {
  key: string;
  label: string;
  type: 'number' | 'string';
  sortDesc?: boolean;
  /** Fixed decimal places for display (e.g. 2 for the ratio score → "4.00"). */
  decimals?: number;
}

/** Render a stat cell, applying the column's fixed decimal places when set. */
function formatStat(c: StandingsColumn, value: unknown, empty: string): string {
  if (value == null || value === '') return empty;
  if (c.decimals != null) {
    const n = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(n)) return n.toFixed(c.decimals);
  }
  return String(value);
}

/**
 * The words that name a table's entrants: a team Tournament's are teams, an individual one's
 * Fighters. Chosen by the Tournament's kind, never guessed from the rows: an empty team Pool has
 * none, and its file was headed Fighter and Club. A team has no club
 * (`@myclash/types/bracket-side`), so a team file has no Club column (`csvClub: null`): an
 * always-empty column says nothing.
 */
function entrantWords(teams: boolean) {
  return teams
    ? {
        column: 'organizer.pools.standings.team',
        csv: 'organizer.csvColumns.team',
        csvClub: null,
        search: 'organizer.pools.standings.searchTeam',
        help: 'team',
      }
    : {
        column: 'organizer.pools.standings.fighter',
        csv: 'organizer.csvColumns.fighter',
        csvClub: 'organizer.csvColumns.club',
        search: 'organizer.pools.standings.searchFighter',
        help: 'fighter',
      };
}

interface OverallResponse {
  rulesetCode: string;
  rulesetVersion: string;
  columns: StandingsColumn[];
  rows: PoolStandingsRow[];
  /** The line under who goes on (S2 part 2); none with one round. */
  cut?: StandingsCut | null;
}

interface ByPoolResponse {
  rulesetCode: string;
  rulesetVersion: string;
  columns: StandingsColumn[];
  pools: Array<{
    poolId: string;
    poolName: string;
    /** Its pool round (0313); none reads as round 1. */
    round?: number;
    /** Its level in a round with levels (0320); absent otherwise. */
    tier?: PoolTier;
    status: 'in_progress' | 'completed';
    rows: PoolStandingsRow[];
  }>;
  cut?: StandingsCut | null;
}

type Mode = 'overall' | 'by-pool';

interface StandingsTabProps {
  tournamentId: string;
  poolPhaseId: string;
  /** Whether the Tournament's entrants are teams (`entrant_kind`): its tables and files say Team. */
  teams: boolean;
  /** The pool round shown, with several rounds (S2 part 2); none: the one round there is. */
  round?: number;
}

function readHashMode(): Mode {
  if (typeof window === 'undefined') return 'overall';
  const hash = window.location.hash.replace('#', '');
  if (hash === 'standings-by-pool') return 'by-pool';
  return 'overall';
}

export function StandingsTab({ tournamentId, poolPhaseId, teams, round }: StandingsTabProps) {
  const { t, locale } = useI18n();

  const [mode, setMode] = useState<Mode>('overall');
  const [overall, setOverall] = useState<OverallResponse | null>(null);
  const [byPool, setByPool] = useState<ByPoolResponse | null>(null);
  const [failure, setFailure] = useState<{ mode: Mode; message: string } | null>(null);
  // Stale-while-revalidate: keep showing the cached payload while
  // a refetch (poll / realtime event / manual button / mode switch)
  // runs in the background. The full-page "Loading…" placeholder
  // only shows when there's no cached data yet for the current mode.
  const [revalidating, setRevalidating] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  // The entrants the bracket seats, from its read (ruling 1390): each one's row is marked "In
  // the bracket". Empty until the read answers.
  const [seated, setSeated] = useState<ReadonlySet<string>>(() => new Set());

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs mode from the URL hash on mount and on hashchange
    setMode(readHashMode());
    function onHash() {
      setMode(readHashMode());
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch lifecycle: revalidating flag toggled before the network request resolves
    setRevalidating(true);
    // A failed re-read keeps the last standings drawn; with none drawn, it is said in their place.
    void apiRequest<OverallResponse | ByPoolResponse>(
      apiUrl,
      round === undefined
        ? `/api/v1/tournaments/${tournamentId}/pool-standings?mode=${mode}`
        : `/api/v1/tournaments/${tournamentId}/pool-standings?mode=${mode}&round=${round}`,
    )
      .then((r) => {
        const message = r.ok
          ? null
          : failureMessage(r, t, t('organizer.pools.standings.loadFailed'));
        setFailure(message ? { mode, message } : null);
        if (!r.ok) return;
        if (mode === 'overall') setOverall(r.data as OverallResponse);
        else setByPool(r.data as ByPoolResponse);
      })
      .finally(() => setRevalidating(false));
  }, [tournamentId, mode, round, refreshKey, t]);

  // Who the bracket seats. No bracket (`null`), nobody seated yet and a refused read all mark
  // nobody: no mark, never a wrong one. A fill between this read and the standings read shows
  // the earlier marks until the next refresh; the later read wins (plan Race 4). The likelier
  // case: the tab's realtime filter watches only Pool bouts, so the last Pool bout's event can
  // make this read run BEFORE the automatic re-fill writes the bracket, and a hand placement
  // fires nothing here; the marks then wait for the 30 s poll or the Refresh button.
  useEffect(() => {
    let cancelled = false;
    void apiRequest<{ seatedEntrantIds?: string[] } | null>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/bracket`,
    ).then((r) => {
      if (cancelled) return;
      setSeated(new Set(r.ok ? r.data?.seatedEntrantIds : undefined));
    });
    return () => {
      cancelled = true;
    };
  }, [tournamentId, refreshKey]);

  const hasDataForMode = mode === 'overall' ? overall !== null : byPool !== null;

  useRealtimeWithFallback({
    channelName: `pool-standings-${tournamentId}-${mode}`,
    table: 'matches',
    filter: `phase_id=eq.${poolPhaseId}`,
    event: '*',
    onEvent: refresh,
    onFallbackPoll: refresh,
    fallbackPollMs: 30_000,
  });

  function selectMode(m: Mode) {
    window.location.hash = m === 'overall' ? '#standings-overall' : '#standings-by-pool';
    setMode(m);
  }

  function exportStandings(
    columns: StandingsColumn[],
    rows: Array<PoolStandingsRow & { _poolName?: string }>,
    filename: string,
    format: CsvFormat,
    includePool?: boolean,
  ) {
    const words = entrantWords(teams);
    const header = [
      t('organizer.csvColumns.rank'),
      t(words.csv),
      ...(words.csvClub ? [t(words.csvClub)] : []),
      ...(includePool ? [t('organizer.csvColumns.pool')] : []),
      ...columns.map((c) => standingsColumnLabel(c, t)),
      t('organizer.csvColumns.status'),
    ];
    const lines = rows.map((row) => [
      row.rank,
      row.displayName,
      ...(words.csvClub ? [row.club?.name ?? ''] : []),
      ...(includePool ? [row._poolName ?? ''] : []),
      ...columns.map((c) => formatStat(c, row.stats[c.key], '')),
      statusLabel('poolState', row.status, t),
    ]);
    // A file of a later round says its round in its name.
    const named =
      round === undefined ? filename : filename.replace(/\.csv$/, `-round-${round}.csv`);
    downloadCsv(named, csvFile([header, ...lines], format));
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="inline-flex gap-1 rounded-md border border-border bg-surface p-1">
          <button
            type="button"
            onClick={() => selectMode('overall')}
            className={`rounded px-3 py-1 text-sm font-medium ${
              mode === 'overall'
                ? 'bg-accent text-accent-foreground'
                : 'text-foreground-secondary hover:bg-background'
            }`}
          >
            {t('organizer.pools.standings.overall')}
          </button>
          <button
            type="button"
            onClick={() => selectMode('by-pool')}
            className={`rounded px-3 py-1 text-sm font-medium ${
              mode === 'by-pool'
                ? 'bg-accent text-accent-foreground'
                : 'text-foreground-secondary hover:bg-background'
            }`}
          >
            {t('organizer.pools.standings.byPool')}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {revalidating && hasDataForMode && (
            <span className="text-xs italic text-muted">{t('common.refreshing')}</span>
          )}
          <button
            type="button"
            onClick={refresh}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
          >
            {t('actions.refresh')}
          </button>

          {mode === 'overall' && overall && overall.rows.length > 0 && (
            <CsvExportMenu
              t={t}
              locale={locale}
              label={t('organizer.pools.standings.exportCsv')}
              onExport={(format) =>
                exportStandings(overall.columns, overall.rows, 'overall-standings.csv', format)
              }
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
            />
          )}
          {mode === 'by-pool' && byPool && byPool.pools.length > 0 && (
            <CsvExportMenu
              t={t}
              locale={locale}
              label={t('organizer.pools.standings.exportAllPools')}
              onExport={(format) => {
                const allRows = byPool.pools.flatMap((p) =>
                  p.rows.map((r) => ({ ...r, _poolName: p.poolName })),
                );
                exportStandings(byPool.columns, allRows, 'all-pools-standings.csv', format, true);
              }}
              className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
            />
          )}
        </div>
      </div>

      {!hasDataForMode &&
        (failure?.mode === mode ? (
          <ReadFailed message={failure.message} onRetry={refresh} />
        ) : (
          <p className="text-sm text-muted">{t('common.loading')}</p>
        ))}

      {hasDataForMode &&
        mode === 'overall' &&
        overall &&
        (overall.rows.length === 0 ? (
          <EmptyState />
        ) : (
          <StandingsTable
            columns={overall.columns}
            rows={overall.rows}
            seated={seated}
            showFilter
            teams={teams}
            cut={overall.cut}
            scope={{ scope: 'overall' }}
          />
        ))}

      {hasDataForMode &&
        mode === 'by-pool' &&
        byPool &&
        (byPool.pools.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-6">
            {byPool.pools.map((pool) => (
              <section key={pool.poolId} className="rounded-lg border border-border bg-surface">
                <header className="flex items-center justify-between border-b border-border px-4 py-3">
                  <h3 className="font-display font-semibold text-lg sm:text-xl text-foreground">
                    {poolWithTier(pool.poolName, pool.tier, t)}
                  </h3>
                  {pool.rows.length > 0 && (
                    <CsvExportMenu
                      t={t}
                      locale={locale}
                      label={t('organizer.pools.standings.exportPool')}
                      onExport={(format) =>
                        exportStandings(
                          byPool.columns,
                          pool.rows,
                          `${pool.poolName}-standings.csv`,
                          format,
                        )
                      }
                      className="text-xs text-foreground-secondary hover:underline"
                    />
                  )}
                </header>
                {pool.rows.length === 0 ? (
                  <p className="px-4 py-6 text-center text-sm text-muted">
                    {t('organizer.pools.standings.emptyPool')}
                  </p>
                ) : (
                  // The table alone is clipped to the corners: the header's export menu opens
                  // below it, and a Pool of one or two rows would cut it off.
                  <div className="overflow-hidden rounded-b-lg">
                    <StandingsTable
                      columns={byPool.columns}
                      rows={pool.rows}
                      seated={seated}
                      teams={teams}
                      cut={byPool.cut}
                      scope={{ scope: 'pool', round: pool.round ?? 1, tier: pool.tier ?? null }}
                    />
                  </div>
                )}
              </section>
            ))}
          </div>
        ))}
    </div>
  );
}

function StandingsTable({
  columns,
  rows,
  seated,
  showFilter,
  teams,
  cut,
  scope,
}: {
  columns: StandingsColumn[];
  rows: PoolStandingsRow[];
  teams: boolean;
  /** The line under who goes on (S2 part 2), drawn while the table is in its own order. */
  cut?: StandingsCut | null;
  scope: { scope: 'overall' } | { scope: 'pool'; round: number; tier?: PoolTier | null };
  /** The entrants the bracket seats: their rows are marked, in any order the table is in. */
  seated: ReadonlySet<string>;
  /** Show the fuzzy fighter-name filter above the table (overall view only). */
  showFilter?: boolean;
}) {
  const { t } = useI18n();

  // Surface the ranking metric (score) first and make it stand out — it's the
  // column the standings are actually ordered by.
  const orderedColumns = [
    ...columns.filter((c) => c.key === 'score'),
    ...columns.filter((c) => c.key !== 'score'),
  ];
  const { query, setQuery, view, sortKey, direction, toggle } = useStandingsView(rows);
  const words = entrantWords(teams);
  const sortAscLabel = t('admin.common.sortAscLabel');
  const sortDescLabel = t('admin.common.sortDescLabel');
  const lastDataIndex = orderedColumns.length - 1;
  const marks = cutMarks(cut, scope, sortKey === null && query.trim() === '');
  const at = linesAt(view, marks);
  const shared = new Set(marks.flatMap((mark) => (mark.shared === null ? [] : [mark.shared])));
  // The lines under a row (-1: above the first), each with its words (S2 part 3: one per level).
  const linesUnder = (index: number) =>
    (at.get(index) ?? []).map((mark) => (
      <CutLineRow
        key={mark.into}
        span={orderedColumns.length + 3}
        label={t(cutLineLabelKey(mark.into), { round: (cut?.round ?? 1) + 1 })}
        note={mark.final ? null : t('common.standingsCut.notFinal')}
      />
    ));
  return (
    <div className="space-y-3">
      {showFilter && (
        <div className="flex items-center gap-2">
          <input
            aria-label={t(words.search)}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(words.search)}
            className="w-72 rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="px-2 text-sm text-muted hover:text-foreground-secondary"
            >
              {t('actions.clear')}
            </button>
          )}
        </div>
      )}
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-background text-left text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="w-16 px-4 py-2 text-center">
              <StandingsHeaderCell
                label={t('organizer.pools.standings.rank')}
                columnKey="rank"
                currentKey={sortKey}
                direction={direction}
                onToggle={toggle}
                help={getColumnHelp('rank', t)}
                align="center"
                tooltipAnchor="start"
                ariaSortAsc={sortAscLabel}
                ariaSortDesc={sortDescLabel}
              />
            </th>
            <th className="px-4 py-2">
              <StandingsHeaderCell
                label={t(words.column)}
                columnKey="fighter"
                currentKey={sortKey}
                direction={direction}
                onToggle={toggle}
                help={getColumnHelp(words.help, t)}
                align="left"
                tooltipAnchor="start"
                ariaSortAsc={sortAscLabel}
                ariaSortDesc={sortDescLabel}
              />
            </th>
            {orderedColumns.map((c, i) => (
              <th
                key={c.key}
                className={
                  c.key === 'score' ? 'bg-accent/10 px-4 py-2 text-center' : 'px-4 py-2 text-center'
                }
              >
                <StandingsHeaderCell
                  label={standingsColumnLabel(c, t)}
                  columnKey={c.key}
                  sortDesc={c.sortDesc}
                  currentKey={sortKey}
                  direction={direction}
                  onToggle={toggle}
                  help={getColumnHelp(c.key, t)}
                  align="center"
                  tooltipAnchor={i === lastDataIndex ? 'end' : 'center'}
                  ariaSortAsc={sortAscLabel}
                  ariaSortDesc={sortDescLabel}
                />
              </th>
            ))}
            <th className="px-4 py-2">
              <StandingsHeaderCell
                label={t('organizer.pools.standings.status')}
                columnKey="status"
                currentKey={sortKey}
                direction={direction}
                onToggle={toggle}
                help={getColumnHelp('status', t)}
                align="left"
                tooltipAnchor="end"
                ariaSortAsc={sortAscLabel}
                ariaSortDesc={sortDescLabel}
              />
            </th>
          </tr>
        </thead>
        <tbody>
          {linesUnder(-1)}
          {view.map((row, index) => (
            <Fragment key={row.entrantId}>
              <tr className="border-b border-border last:border-0 hover:bg-background">
                <td className="px-4 py-2 text-center font-mono tabular-nums text-foreground-secondary">
                  {row.rank}
                </td>
                <td className="px-4 py-2">
                  {/* A team's row is named by the team (`sideLabel`) and carries its colour;
                      a Fighter has none. */}
                  {row.colour && (
                    <span className="mr-1.5 inline-flex align-middle">
                      <TournamentColorDot color={row.colour} />
                    </span>
                  )}
                  <span className="font-medium text-foreground">{row.displayName}</span>
                  {/* An out team keeps its row, marked (ruling 1348). A Fighter's row is as it
                      was: its out status is always null, so no badge and no space. */}
                  {teamOutStatusOf(row.outStatus) && (
                    <>
                      {' '}
                      <TeamOutBadge outStatus={row.outStatus} />
                    </>
                  )}
                  {/* In the bracket (rulings 1390, 1400): words, not a colour alone. */}
                  {seated.has(row.entrantId) && (
                    <>
                      {' '}
                      <StatusBadge semantic="ready" size="sm">
                        {t('organizer.pools.standings.inBracket')}
                      </StatusBadge>
                    </>
                  )}
                  {row.club && (
                    <span className="ml-2 rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                      {row.club.abbreviation ?? row.club.name}
                    </span>
                  )}
                </td>
                {orderedColumns.map((c) => (
                  <td
                    key={c.key}
                    className={
                      c.key === 'score'
                        ? 'bg-accent/5 px-4 py-2 text-center font-mono text-base font-bold tabular-nums text-foreground'
                        : 'px-4 py-2 text-center font-mono tabular-nums text-foreground-secondary'
                    }
                  >
                    {formatStat(c, row.stats[c.key], '—')}
                  </td>
                ))}
                <td className="px-4 py-2">
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                      row.status === 'completed'
                        ? 'bg-success/10 text-success'
                        : 'bg-border text-foreground-secondary'
                    }`}
                  >
                    {statusLabel('poolState', row.status, t)}
                  </span>
                  {shared.has(row.rank) && (
                    <span className="ml-2 text-xs text-accent">
                      {t('common.standingsCut.someGoOn')}
                    </span>
                  )}
                </td>
              </tr>
              {linesUnder(index)}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmptyState() {
  const { t } = useI18n();

  return (
    <div className="rounded-md border border-dashed border-border bg-background p-8 text-center text-sm text-muted">
      {t('organizer.pools.standings.noMatchesYet')}
    </div>
  );
}
