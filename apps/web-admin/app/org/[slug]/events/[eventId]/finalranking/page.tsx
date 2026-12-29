'use client';

/**
 * Final ranking — Route: /org/[slug]/events/[eventId]/finalranking
 *
 * The admin mirror of the public final-ranking tab: the bracket placement
 * (Champion → Runner-up → 3rd/4th → earlier rounds), with fighters eliminated
 * in the same round separated by the Pool standings. Data: GET /tournaments/:id/
 * final-ranking (the API's places) + GET /tournaments/:id/bracket (round names).
 */

import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  TeamChip,
  TournamentColorDot,
  useToast,
  roundGroupName,
  type FinalRankingEntry,
  CsvExportMenu,
} from '@myclash/ui';
import {
  rankingToCsv,
  rankingToPrintHtml,
  type ExportRow,
  type RankingHeaders,
} from './final-ranking-export';
import { LevelRuns } from './LevelRuns';
import { useFinalRankingData } from './useFinalRankingData';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { openPrintWindow } from '@/lib/print-window';
import { downloadCsv } from '@/lib/csv-file';
import { slugFromName, type CsvFormat } from '@myclash/types';
import { scoreText } from '@myclash/types/score-decimals';
import { useTournamentChoice } from '@/hooks/useTournamentChoice';
import { seatKindOf } from '../pools/pool-seats';

type Translator = (key: string, values?: Record<string, string | number>) => string;

interface Tournament {
  id: string;
  name: string;
  color?: string | null;
  entrant_kind?: string | null;
}

const apiUrl = getPublicApiUrl();

export default function FinalRankingPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const { t, locale } = useI18n();
  const toast = useToast();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const [listAttempt, setListAttempt] = useState(0);
  const [selectedTournament, setSelectedTournament] = useTournamentChoice(
    eventId,
    tournaments.map((tour) => tour.id),
  );

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<Tournament[]>(apiUrl, `/api/v1/events/${eventId}/tournaments`, {
      signal: controller.signal,
    }).then((r) => {
      setListError(r.ok ? null : failureMessage(r, t, t('organizer.tournaments.loadError')));
      if (r.ok) setTournaments(r.data);
    });
    return () => controller.abort();
  }, [eventId, listAttempt, t]);

  const read = useFinalRankingData(selectedTournament);
  const { bracket, ranking: answer, loading, reread } = read;
  const unread = listError ?? (answer ? null : read.error);
  const retry = listError ? () => setListAttempt((n) => n + 1) : reread;

  const maxRound = useMemo(
    () => (bracket?.slots ?? []).reduce((m, s) => Math.max(m, s.round), 0),
    [bracket],
  );
  // The API's final places: this page no longer calculates them (Task 4, decision 40).
  const ranking = useMemo<FinalRankingEntry[]>(() => answer?.entries ?? [], [answer]);

  const selected = tournaments.find((tour) => tour.id === selectedTournament) ?? null;
  const tournamentName = selected?.name ?? t('organizer.finalRanking.tournamentFallback');
  // A team Tournament ranks teams: the column says so (call 7 of slice 1c-1).
  const ranksTeams = seatKindOf(selected) === 'team';
  const exportRows = useMemo<ExportRow[]>(
    () =>
      ranking.map((entry) => ({
        rank: entry.place,
        fighter: entry.fighterName,
        club: entry.clubAbbrev ?? '',
        result: resultLabel(entry, maxRound, t),
        poolScore: entry.poolScore != null ? scoreText(entry.poolScore) : '',
      })),
    [ranking, maxRound, t],
  );

  // The columns of the file and the print, in the reader's language (O20).
  // A team has no club: a team ranking's file and print have no Club column.
  const headers: RankingHeaders = {
    rank: t('organizer.csvColumns.rank'),
    entrant: ranksTeams ? t('organizer.csvColumns.team') : t('organizer.csvColumns.fighter'),
    club: ranksTeams ? null : t('organizer.csvColumns.club'),
    result: t('organizer.csvColumns.result'),
    poolScore: t('organizer.csvColumns.poolScore'),
  };

  function exportCsv(format: CsvFormat) {
    if (exportRows.length === 0) return;
    downloadCsv(
      `final-ranking-${slugify(tournamentName)}.csv`,
      rankingToCsv(exportRows, headers, format),
    );
  }

  function printRanking() {
    if (exportRows.length === 0) return;
    openPrintWindow(
      rankingToPrintHtml(
        t('organizer.finalRanking.printTitle', { name: tournamentName }),
        exportRows,
        headers,
      ),
      () => toast.error(t('organizer.printWindow.popupBlocked')),
    );
  }

  const canExport = !loading && ranking.length > 0;

  return (
    <main className="mx-auto max-w-[110rem] px-4 py-6">
      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <div className="mb-1 flex items-center gap-2 text-sm text-muted">
            <OrgCrumb slug={slug} className="hover:text-foreground-secondary" />
            <span>/</span>
            <EventCrumb
              slug={slug}
              eventId={eventId}
              className="hover:text-foreground-secondary"
              fallback={t('organizer.finalRanking.breadcrumbEvent')}
            />
            <span>/</span>
            <span className="font-medium text-foreground">{t('organizer.finalRanking.title')}</span>
          </div>
          <h1 className="font-display font-bold text-2xl sm:text-3xl">
            {t('organizer.finalRanking.title')}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {answer?.source === 'pools'
              ? t('organizer.finalRanking.subtitlePools')
              : answer?.source === 'swiss'
                ? t('organizer.finalRanking.subtitleSwiss')
                : ranksTeams
                  ? t('organizer.finalRanking.subtitleTeam')
                  : t('organizer.finalRanking.subtitle')}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <CsvExportMenu
            t={t}
            locale={locale}
            label={t('organizer.schedulePage.grid.exportCsv')}
            onExport={exportCsv}
            disabled={!canExport}
            className="rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground-secondary transition-colors hover:border-border disabled:cursor-not-allowed disabled:opacity-40"
          />
          <button
            type="button"
            onClick={printRanking}
            disabled={!canExport}
            className="rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground-secondary transition-colors hover:border-border disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t('organizer.finalRanking.printPdf')}
          </button>
        </div>
      </div>

      {tournaments.length > 1 && (
        <nav
          aria-label={t('organizer.bracketPage.tournamentTabsLabel')}
          className="mb-4 flex flex-wrap gap-1 border-b border-border"
        >
          {tournaments.map((tour) => {
            const active = tour.id === selectedTournament;
            return (
              <button
                key={tour.id}
                type="button"
                onClick={() => setSelectedTournament(tour.id)}
                aria-current={active ? 'page' : undefined}
                className={[
                  'inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'border-accent text-accent'
                    : 'border-transparent text-foreground-secondary hover:text-foreground',
                ].join(' ')}
              >
                <TournamentColorDot color={tour.color} size="sm" />
                <span>{tour.name}</span>
              </button>
            );
          })}
        </nav>
      )}

      {!loading && answer && (
        <LevelRuns
          key={selectedTournament}
          tournamentId={selectedTournament}
          answer={answer}
          onAnswered={reread}
        />
      )}
      {loading ? (
        <p className="text-sm text-muted">{t('organizer.finalRanking.loading')}</p>
      ) : unread ? (
        <ReadFailed message={unread} onRetry={retry} />
      ) : answer?.waitsForOrganiser ? null : ranking.length === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-border py-16 text-center">
          <p className="text-sm text-muted">{t('organizer.finalRanking.emptyRanking')}</p>
        </div>
      ) : (
        <DataTable>
          <DataTableHead>
            <DataTableCell as="th" className="w-16 text-center">
              {t('organizer.finalRanking.colRank')}
            </DataTableCell>
            <DataTableCell as="th">
              {ranksTeams
                ? t('organizer.finalRanking.colTeam')
                : t('organizer.finalRanking.colFighter')}
            </DataTableCell>
            <DataTableCell as="th">{t('organizer.finalRanking.colResult')}</DataTableCell>
            <DataTableCell as="th" className="text-right">
              {t('organizer.finalRanking.colPoolScore')}
            </DataTableCell>
          </DataTableHead>
          <tbody>
            {ranking.map((entry) => (
              <DataTableRow key={entry.entrantId}>
                <DataTableCell className="text-center font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                    {medalFor(entry.place)}
                    {entry.place}
                  </span>
                </DataTableCell>
                <DataTableCell>
                  <span className="font-medium text-foreground">
                    <TeamChip colour={entry.colour} />
                    {entry.fighterName}
                  </span>
                  {entry.clubAbbrev && (
                    <span className="ml-2 rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                      {entry.clubAbbrev}
                    </span>
                  )}
                </DataTableCell>
                <DataTableCell className="text-foreground-secondary">
                  {resultLabel(entry, maxRound, t)}
                </DataTableCell>
                <DataTableCell className="text-right font-mono tabular-nums text-foreground-secondary">
                  {entry.poolScore != null ? scoreText(entry.poolScore) : '—'}
                </DataTableCell>
              </DataTableRow>
            ))}
          </tbody>
        </DataTable>
      )}
    </main>
  );
}

const slugify = (name: string) => slugFromName(name, 60) || 'tournament';

function medalFor(place: number): string {
  if (place === 1) return '🥇';
  if (place === 2) return '🥈';
  if (place === 3) return '🥉';
  return '';
}

function resultLabel(entry: FinalRankingEntry, maxRound: number, t: Translator): string {
  switch (entry.resultKind) {
    case 'champion':
      return t('organizer.finalRanking.resultChampion');
    case 'runnerUp':
      return t('organizer.finalRanking.resultRunnerUp');
    case 'third':
      return t('organizer.finalRanking.resultThird');
    case 'fourth':
      return t('organizer.finalRanking.resultFourth');
    case 'round':
      return roundLabel(entry.eliminationRound ?? 0, maxRound, t);
    case 'pool':
      return t('organizer.finalRanking.resultPools');
    case 'swiss':
      // Placed by the Swiss standings, not eliminated in a round.
      return t('organizer.finalRanking.resultSwiss');
  }
}

/** Phase name for the round a fighter was eliminated in (deepest = Semi-finals). */
function roundLabel(round: number, maxRound: number, t: Translator): string {
  const remaining = maxRound - round;
  if (remaining <= 0) return t('organizer.finalRanking.roundFinal');
  if (remaining === 1) return t('organizer.finalRanking.roundSemis');
  if (remaining === 2) return t('organizer.finalRanking.roundQuarters');
  return roundGroupName(`R${1 << (remaining + 1)}`, t);
}
