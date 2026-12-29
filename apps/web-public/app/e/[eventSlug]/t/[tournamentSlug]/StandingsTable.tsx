'use client';

/**
 * StandingsTable — T-605
 *
 * Renders pool standings in lyonamhe.fr layout: V / Pts+ / Pts− / Dbl / Score
 * Subscribes to Supabase Realtime for live updates when exchanges change.
 *
 * AC: Pool standings update live (within 1s of exchange entry).
 */

import { fetchRenewingLogin } from '@myclash/api-client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { useRealtimeWithFallback } from '@/lib/supabase-browser';
import { getPublicApiUrl } from '@/lib/api-url';
import { useI18n } from '@myclash/next-i18n/client';
import {
  CutLineRow,
  TournamentColorDot,
  cutLineLabelKey,
  cutMarks,
  isOwnSide,
  linesAt,
  standingsColumnLabel,
  useGlide,
  type CutMarks,
} from '@myclash/ui';
import { formatStat, poolColumnsOf, type PoolColumns } from './pool-table-columns';
import { toStandingRow, type ApiPoolStandings } from './tournament-data';
import { sideName, type TeamHrefs } from '../../_components/team-link';
import type { StandingRow } from './tournament-data';
import { TeamOutBadge } from '../../_components/TeamOutBadge';
import { InBracketMark } from '../../_components/InBracketMark';

/** A row of the table, with the ruleset's own numbers for the columns that are not fixed. */
type PoolRow = StandingRow & { stats?: Record<string, number | string> };

/** One Pool's table: its rows, and the lines under who goes on (S2 parts 2, 3), with the Pool's places. */
export interface PoolTable {
  rows: PoolRow[];
  columns: PoolColumns;
  line: { marks: CutMarks[]; ranks: number[]; next: number } | null;
}

/** The table of a Pool in the answer of every Pool, or null when it is not there. */
export function tableOfPool(
  data: ApiPoolStandings | null | undefined,
  poolId: string,
): PoolTable | null {
  const pool = data?.pools?.find((p) => p.poolId === poolId);
  if (!pool) return null;
  const table = { scope: 'pool' as const, round: pool.round ?? 1, tier: pool.tier ?? null };
  const marks = cutMarks(data?.cut, table, true);
  const ranks = pool.rows.map((row) => row.rank);
  const next = (data?.cut?.round ?? 1) + 1;
  return {
    rows: pool.rows.map((row) => ({ ...toStandingRow(row), stats: row.stats })),
    columns: poolColumnsOf(data?.columns),
    line: marks.length > 0 ? { marks, ranks, next } : null,
  };
}

interface Props {
  poolId: string;
  poolName: string;
  /** The table as the page brought it, shown until the browser reads it. */
  initialStandings: PoolRow[];
  initialLine?: PoolTable['line'];
  initialColumns?: PoolColumns;
  tournamentId: string;
  /**
   * Whether the Tournament's entrants are teams (`tournament.entrantKind === 'team'`): the column
   * says Team, then. Never guessed from the rows: a Pool that seats nobody has none to read.
   */
  teams: boolean;
  /** Personal space: mark the viewer's own row with a "YOU" chip. */
  highlightSideId?: string | null;
  /** Each team's page by its side key: its name is a link (A7). None in the personal space. */
  teamHrefs?: TeamHrefs;
  /** The entrants the bracket holds (rulings 1390, 1400): their rows are marked "In the bracket". */
  seated: ReadonlySet<string>;
}

/**
 * The line under a row belongs to its cells, in a table whose borders are separate: a collapsed
 * border stayed behind while its row glided, and in WebKit the cut line's red one went with a row.
 * None under the last row. The caller leaves both off above a cut line, which draws its own.
 */
export const ROW_LINE = '[&>td]:border-b [&>td]:border-border last:[&>td]:border-b-0';
/** The same line, under the header. */
export const HEAD_LINE = '[&>th]:border-b [&>th]:border-border';

/** Personal-space "YOU" chip marking the viewer's own row. */
function YouChip({ label }: { label: string }) {
  return (
    <span className="shrink-0 rounded bg-accent px-1 py-px text-[11px] font-bold uppercase leading-none text-accent-foreground">
      {label}
    </span>
  );
}

export function StandingsTable({
  poolId,
  poolName,
  initialStandings,
  initialLine = null,
  initialColumns = poolColumnsOf(undefined),
  tournamentId,
  teams,
  highlightSideId,
  teamHrefs,
  seated,
}: Props) {
  const { t } = useI18n();
  const [standings, setStandings] = useState<PoolRow[]>(initialStandings);
  const [columns, setColumns] = useState<PoolColumns>(initialColumns);
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);
  const [line, setLine] = useState<PoolTable['line']>(initialLine);
  // A first read has landed: from the next one on, a row that changes place glides to it.
  const [landed, setLanded] = useState(false);
  const body = useRef<HTMLTableSectionElement>(null);
  const order = standings.map((row) => row.entrantId);
  useGlide(body, order, { armed: landed, onSetChange: 'still' });

  /**
   * Re-fetch this pool's standings.
   *
   * This used to GET `pools/:poolId/standings`, which has never existed — so it
   * 404'd, `if (res.ok)` swallowed it, and the table never populated. The real
   * endpoint is `tournaments/:tournamentId/pool-standings?mode=by-pool`: public,
   * already implemented, and until now it had zero callers anywhere.
   *
   * Deliberately NOT a new `pools/:poolId/standings` route — by-pool already
   * computes exactly this, and pool-standings.service.ts documents how a
   * previous divergent standings query silently returned all-zero standings.
   * A second implementation of the ruleset scoring chain is that trap again.
   */
  async function fetchRows(): Promise<PoolTable | null> {
    try {
      // Resolve client-side — the public (browser-reachable) URL.
      const apiUrl = getPublicApiUrl();
      const res = await fetchRenewingLogin(
        apiUrl,
        `/api/v1/tournaments/${tournamentId}/pool-standings?mode=by-pool`,
        { cache: 'no-store', credentials: 'include' },
      );
      if (!res.ok) return null;
      return tableOfPool((await res.json()) as ApiPoolStandings, poolId);
    } catch {
      return null; // Keep showing last known standings
    }
  }

  async function refresh() {
    setUpdating(true);
    try {
      const read = await fetchRows();
      setFailed(!read);
      if (read) {
        setStandings(read.rows);
        setLine(read.line);
        setColumns(read.columns);
        setLanded(true);
      }
    } finally {
      setUpdating(false);
    }
  }

  // Subscribe to score changes for this pool's matches. NOTE: bind to
  // `matches` (updated on every exchange-driven score recompute), NOT to
  // `exchanges` — exchanges has no pool_id column, and an invalid filter
  // column errors the whole channel join (standings never live-refresh).
  // Flag-aware: honors the disable_realtime kill-switch + polls on WS loss.
  useRealtimeWithFallback({
    channelName: `pool-standings-${poolId}`,
    table: 'matches',
    filter: `pool_id=eq.${poolId}`,
    onEvent: () => void refresh(),
    onFallbackPoll: () => void refresh(),
  });

  // Fetch once on mount. The page brings the table (`initialStandings`), but the personal space
  // does not, and a page shown again with Back or from the phone's copy brings an old
  // one. The realtime hook only calls refresh() on an event or on WS *loss*, so a
  // healthy socket and a quiet pool means no read at all.
  // fetchRows() rather than refresh(): refresh() flips `updating` synchronously,
  // and setState in an effect body trips react-hooks/set-state-in-effect. Here
  // the state lands in a post-await callback, which is what the rule asks for.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const read = await fetchRows();
      if (cancelled) return;
      setFailed(!read);
      if (read) {
        setStandings(read.rows);
        setLine(read.line);
        setColumns(read.columns);
        setLanded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // fetchRows closes over poolId/tournamentId; re-run only when those change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolId, tournamentId]);

  // Read with the rows they were drawn for: lines that no longer fit the table are not drawn.
  const at =
    line && line.ranks.length === standings.length
      ? linesAt(
          line.ranks.map((rank) => ({ rank })),
          line.marks,
        )
      : new Map<number, CutMarks[]>();
  const shared = new Set(
    line?.marks.flatMap((mark) => (mark.shared === null ? [] : [mark.shared])),
  );
  // The name, wins, points for, points against and doubles; then the ones the ruleset brings.
  const span = 5 + columns.ranked.length + (columns.score ? 1 : 0);
  const cutRows = (index: number) =>
    (at.get(index) ?? []).map((mark) => (
      <CutLineRow
        key={mark.into}
        dense
        span={span}
        label={t(cutLineLabelKey(mark.into), { round: line?.next ?? 2 })}
        note={mark.final ? null : t('common.standingsCut.notFinal')}
      />
    ));
  return (
    <div
      className="rounded-xl border border-border bg-surface p-4 shadow-sm"
      role="region"
      aria-label={t('publicApp.tournament.standings.poolRegionLabel', { pool: poolName })}
      aria-live="polite"
    >
      <h3 className="mb-3 flex items-center gap-2 font-display text-lg font-semibold text-foreground sm:text-xl">
        {poolName}
        {updating && (
          <span
            aria-hidden="true"
            className="h-3 w-3 animate-spin rounded-full border border-border border-t-accent"
          />
        )}
      </h3>

      <div className="overflow-x-auto overflow-y-hidden">
        <table className="w-full border-separate border-spacing-0 text-sm">
          <thead>
            <tr
              className={`text-xs uppercase tracking-wider text-muted ${at.has(-1) ? '' : HEAD_LINE}`}
            >
              <th className="py-2 pr-3 text-left font-semibold">
                {teams
                  ? t('publicApp.tournament.standings.colTeam')
                  : t('publicApp.tournament.standings.colFighter')}
              </th>
              <th className="w-8 px-2 py-2 text-center font-semibold">
                {t('publicApp.tournament.standings.colWins')}
              </th>
              <th className="w-10 px-2 py-2 text-center font-semibold">
                {t('publicApp.tournament.standings.colPointsFor')}
              </th>
              <th className="w-10 px-2 py-2 text-center font-semibold">
                {t('publicApp.tournament.standings.colPointsAgainst')}
              </th>
              <th className="w-8 px-2 py-2 text-center font-semibold">
                {t('publicApp.tournament.standings.colDoubles')}
              </th>
              {columns.ranked.map((column) => (
                <th key={column.key} className="px-2 py-2 text-center font-semibold">
                  {standingsColumnLabel(column, t)}
                </th>
              ))}
              {columns.score && (
                <th className="w-16 bg-accent/10 px-2 py-2 text-right font-bold normal-case tracking-normal text-accent">
                  {t('publicApp.tournament.standings.colScore')}
                </th>
              )}
            </tr>
          </thead>
          <tbody ref={body}>
            {/* One line in each Pool's table: a box with a button in each would fill the page. */}
            {failed && standings.length === 0 && (
              <tr>
                <td colSpan={span} className="py-3 text-muted">
                  {t('publicApp.tournament.partFailed')}
                </td>
              </tr>
            )}
            {cutRows(-1)}
            {standings.map((row, idx) => {
              const isYou = isOwnSide(row.entrantId, highlightSideId);
              return (
                <Fragment key={row.entrantId}>
                  <tr
                    data-glide-id={row.entrantId}
                    className={[
                      at.has(idx) ? '' : ROW_LINE,
                      isYou ? 'bg-accent/5' : '',
                      idx === 0 ? 'text-foreground' : 'text-foreground-secondary',
                    ].join(' ')}
                  >
                    <td className="py-2 pr-3">
                      <p
                        className={[
                          'flex items-center gap-1 font-medium leading-tight',
                          isYou ? 'font-bold text-accent' : 'text-foreground',
                        ].join(' ')}
                      >
                        {/* A team's colour chip by its name (call 6); a Fighter has none. */}
                        <TournamentColorDot color={row.colour} size="em" />
                        {sideName(row.fighterName, teamHrefs?.[row.entrantId])}
                        {/* An out team keeps its row, marked (ruling 1348); a Fighter's is as it was. */}
                        <TeamOutBadge outStatus={row.outStatus} t={t} inFlexGap />
                        {seated.has(row.entrantId) && <InBracketMark t={t} />}
                        {isYou && <YouChip label={t('publicApp.me.hub.youChip')} />}
                      </p>
                      {row.clubName && <p className="text-xs text-muted">{row.clubName}</p>}
                      {line && shared.has(line.ranks[idx] ?? -1) && (
                        <p className="text-xs text-accent">{t('common.standingsCut.someGoOn')}</p>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center font-bold">{row.wins}</td>
                    <td className="px-2 py-2 text-center">{row.pointsFor}</td>
                    <td className="px-2 py-2 text-center">{row.pointsAgainst}</td>
                    <td className="px-2 py-2 text-center">{row.doubles}</td>
                    {columns.ranked.map((column) => (
                      <td key={column.key} className="px-2 py-2 text-center">
                        {formatStat(column, row.stats?.[column.key])}
                      </td>
                    ))}
                    {columns.score && (
                      <td className="bg-accent/5 py-2 px-2 text-right font-mono font-bold text-foreground">
                        {formatStat(columns.score, row.score)}
                      </td>
                    )}
                  </tr>
                  {cutRows(idx)}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
