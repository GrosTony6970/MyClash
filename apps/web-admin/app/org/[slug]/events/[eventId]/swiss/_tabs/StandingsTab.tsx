'use client';

/**
 * The Swiss standings, ruleset-driven like the pool ones.
 *
 * The API decides the columns — it prepends `swissPts` and whichever tiebreaks
 * the organiser put in the chain, so a reorder there changes this table with no
 * edit here. It also adds a `score` column when the ruleset declares none,
 * because ranking by the ruleset score is offered on every ruleset and nobody
 * should be placed on a number they cannot see.
 */

import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { CsvExportMenu, standingsColumnLabel } from '@myclash/ui';
import type { SwissStandingsWireRow } from '@myclash/types/pool-standings';
import { useCallback, useEffect, useState } from 'react';
import { StandingsHeaderCell } from '@/components/standings/StandingsHeaderCell';
import { useStandingsView } from '@/components/standings/useStandingsView';
import { getColumnHelp } from '@/components/standings/columnHelp';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { downloadCsv } from '@/lib/csv-file';
import { csvFile, type CsvFormat } from '@myclash/types';

interface StandingsColumn {
  key: string;
  label: string;
  type?: 'number' | 'string';
  sortDesc?: boolean;
  decimals?: number;
}

interface SwissStandings {
  columns: StandingsColumn[];
  rankBy: 'swissPts' | 'rulesetScore';
  tiebreakChain: string[];
  roundsCompleted: number;
  roundCount: number;
  rows: SwissStandingsWireRow[];
}

export function StandingsTab({ tournamentId }: { tournamentId: string }) {
  const { t, locale } = useI18n();

  const [data, setData] = useState<SwissStandings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      const r = await apiRequest<SwissStandings>(
        getPublicApiUrl(),
        `/api/v1/tournaments/${tournamentId}/swiss-standings`,
        signal ? { signal } : {},
      );
      // An abort means a newer load is already running, and it owns the spinner.
      if (!r.ok && r.kind === 'aborted') return;
      if (r.ok) setData(r.data);
      setError(r.ok ? null : failureMessage(r, t, t('organizer.swiss.standings.loadFailed')));
      setLoading(false);
    },
    [tournamentId, t],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async fetch lifecycle
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (loading && !data) return <p className="text-sm text-muted">{t('common.loading')}</p>;
  if (error && !data) return <ReadFailed message={error} onRetry={() => void load()} />;
  if (!data || data.rows.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted">{t('organizer.swiss.standings.empty')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted">
          {t('organizer.swiss.standings.after', {
            done: data.roundsCompleted,
            total: data.roundCount,
          })}{' '}
          · {t(`organizer.swiss.standings.rankedBy.${data.rankBy}`)}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
          >
            {t('actions.refresh')}
          </button>
          <CsvExportMenu
            t={t}
            locale={locale}
            label={t('organizer.swiss.standings.exportCsv')}
            onExport={(format) => downloadCsv('swiss-standings.csv', standingsCsv(data, t, format))}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-foreground-secondary hover:bg-background"
          />
        </div>
      </div>
      <SwissTable columns={data.columns} rows={data.rows} />
    </div>
  );
}

function SwissTable({
  columns,
  rows,
}: {
  columns: StandingsColumn[];
  rows: SwissStandingsWireRow[];
}) {
  const { t } = useI18n();

  const { query, setQuery, view, sortKey, direction, toggle } = useStandingsView(rows);
  const sortAscLabel = t('admin.common.sortAscLabel');
  const sortDescLabel = t('admin.common.sortDescLabel');
  return (
    <div className="space-y-3">
      <input
        aria-label={t('organizer.pools.standings.searchFighter')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={t('organizer.pools.standings.searchFighter')}
        className="w-72 rounded-md border border-border px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/30"
      />
      <div className="overflow-x-auto rounded-lg border border-border bg-surface">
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
                  label={t('organizer.pools.standings.fighter')}
                  columnKey="fighter"
                  currentKey={sortKey}
                  direction={direction}
                  onToggle={toggle}
                  help={getColumnHelp('fighter', t)}
                  align="left"
                  tooltipAnchor="start"
                  ariaSortAsc={sortAscLabel}
                  ariaSortDesc={sortDescLabel}
                />
              </th>
              {columns.map((column, index) => (
                <th
                  key={column.key}
                  className={
                    column.key === 'swissPts'
                      ? 'bg-accent/10 px-4 py-2 text-center'
                      : 'px-4 py-2 text-center'
                  }
                >
                  <StandingsHeaderCell
                    label={standingsColumnLabel(column, t)}
                    columnKey={column.key}
                    sortDesc={column.sortDesc}
                    currentKey={sortKey}
                    direction={direction}
                    onToggle={toggle}
                    help={getColumnHelp(column.key, t)}
                    align="center"
                    tooltipAnchor={index === columns.length - 1 ? 'end' : 'center'}
                    ariaSortAsc={sortAscLabel}
                    ariaSortDesc={sortDescLabel}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.map((row) => (
              <tr key={row.entrantId} className="border-b border-border last:border-0">
                <td className="px-4 py-2 text-center font-semibold">{row.rank}</td>
                <td className="px-4 py-2">
                  <span className="font-medium text-foreground">{row.displayName}</span>
                  {row.club && (
                    <span className="ml-2 text-xs text-muted">
                      {row.club.abbreviation ?? row.club.name}
                    </span>
                  )}
                  {row.withdrawn && (
                    // Their played results still count — for them and for every
                    // opponent's Buchholz. The pill says "not in later rounds",
                    // not "removed".
                    <span className="ml-2 rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-warning">
                      {t('organizer.swiss.standings.withdrawn', {
                        round: row.withdrawnAtRound ?? 0,
                      })}
                    </span>
                  )}
                </td>
                {columns.map((column) => (
                  <td key={column.key} className="px-4 py-2 text-center">
                    {formatStat(column, row.stats[column.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatStat(column: StandingsColumn, value: unknown, empty = '—'): string {
  if (value == null || value === '') return empty;
  if (column.decimals != null) {
    const parsed = typeof value === 'number' ? value : Number(value);
    if (Number.isFinite(parsed)) return parsed.toFixed(column.decimals);
  }
  return String(value);
}

/** The Swiss standings as a file: the reader's words, an empty cell where the screen says —. */
function standingsCsv(data: SwissStandings, t: Translator, format: CsvFormat): string {
  const header = [
    t('organizer.csvColumns.rank'),
    t('organizer.csvColumns.fighter'),
    t('organizer.csvColumns.club'),
    ...data.columns.map((c) => standingsColumnLabel(c, t)),
    t('organizer.csvColumns.withdrawnAtRound'),
  ];
  const rows = data.rows.map((row) => [
    row.rank,
    row.displayName,
    row.club?.name ?? '',
    ...data.columns.map((c) => formatStat(c, row.stats[c.key], '')),
    row.withdrawn ? (row.withdrawnAtRound ?? '') : '',
  ]);
  return csvFile([header, ...rows], format);
}
