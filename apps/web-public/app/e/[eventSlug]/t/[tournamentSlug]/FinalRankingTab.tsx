'use client';

/**
 * Final Ranking — the public mirror of the admin Final ranking page. Renders
 * the same tokenized table (Rank / Fighter / Result / Pool score, medals on the
 * top 3, club pills) from the final places the API makes
 * (`GET /tournaments/:id/final-ranking`): the same list as the admin page, the
 * League and the careers, and with no bracket, the last pool round's places
 * (decision 41). The bracket slots the page SSR passes name the rounds only.
 *
 * Visibility on the parent TournamentTabs is always TRUE so visitors know the
 * section exists; the content waits until the Tournament is decided.
 */

import { fetchRenewingLogin } from '@myclash/api-client';
import { useI18n, type Translator } from '@myclash/next-i18n/client';
import { useEffect, useState } from 'react';

import { isOwnSide, roundGroupName, TeamChip, type FinalRankingEntry } from '@myclash/ui';
import type { FinalRankingAnswer } from '@myclash/types';
import { scoreText } from '@myclash/types/score-decimals';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/me/ReadFailed';
import { SelfRowFocus } from './SelfRowFocus';
import { sideName, type TeamHrefs } from '../../_components/team-link';
import type { BracketSlot } from './tournament-data';

interface Props {
  tournamentId: string;
  /** The places as the page brought them, shown until the browser reads them. None in the personal space. */
  first?: FinalRankingAnswer | null;
  /** The bracket's slots: their rounds name the round of a loss. */
  bracketSlots: BracketSlot[];
  /** Personal space: mark the viewer's own row with a "YOU" chip. */
  highlightSideId?: string | null;
  /** Each team's page by its side key: its name is a link (A7). None in the personal space. */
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

export function FinalRankingTab({
  tournamentId,
  first,
  bracketSlots,
  highlightSideId,
  teamHrefs,
}: Props) {
  const { t } = useI18n();

  // Undefined while the first read runs; null when it failed with nothing to show.
  const [answer, setAnswer] = useState<FinalRankingAnswer | null | undefined>(first ?? undefined);
  const [asked, setAsked] = useState(0);

  // Resolved client-side: getPublicApiUrl() returns the browser-reachable public URL (a
  // server-passed prop would be the docker-internal host, unreachable from the browser).
  useEffect(() => {
    const controller = new AbortController();
    const apiUrl = getPublicApiUrl();
    void fetchRenewingLogin(apiUrl, `/api/v1/tournaments/${tournamentId}/final-ranking`, {
      cache: 'no-store',
      credentials: 'include',
      signal: controller.signal,
    })
      .then((r) => (r.ok ? (r.json() as Promise<FinalRankingAnswer>) : null))
      .then((read) => setAnswer((before) => read ?? before ?? null))
      .catch(() => {
        if (!controller.signal.aborted) setAnswer((before) => before ?? null);
      });
    return () => controller.abort();
  }, [tournamentId, asked]);

  if (answer === undefined) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
        {t('publicApp.tournament.finalRankingComputing')}
      </div>
    );
  }

  // Not "will appear once every match is complete": nobody knows.
  if (answer === null) {
    const retry = () => {
      setAnswer(undefined);
      setAsked((n) => n + 1);
    };
    return <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={retry} />;
  }

  const ranking = answer.entries ?? [];
  if (!answer.decided || ranking.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted">
        {answer.waitsForOrganiser
          ? t('publicApp.tournament.finalRankingWaits')
          : t('publicApp.tournament.finalRankingPending')}
      </div>
    );
  }

  const maxRound = bracketSlots.reduce((m, s) => Math.max(m, s.round), 0);

  // A team Tournament ranks teams only: its column says so, and a team has no club pill.
  const ranksTeams = ranking.some((entry) => entry.kind === 'team');

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-surface">
      {/* Personal space: scroll the viewer's own row into view on landing. */}
      <SelfRowFocus panelId="panel-finalranking" active={!!highlightSideId} />
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-background text-left text-xs uppercase tracking-wide text-muted">
          <tr>
            <th className="w-16 px-4 py-2 text-center">
              {t('publicApp.tournament.finalRanking.colRank')}
            </th>
            <th className="px-4 py-2">
              {ranksTeams
                ? t('publicApp.tournament.finalRanking.colTeam')
                : t('publicApp.tournament.finalRanking.colFighter')}
            </th>
            <th className="px-4 py-2">{t('publicApp.tournament.finalRanking.colResult')}</th>
            <th className="px-4 py-2 text-right">
              {t('publicApp.tournament.finalRanking.colPoolScore')}
            </th>
          </tr>
        </thead>
        <tbody>
          {ranking.map((entry) => {
            const poolScoreText = entry.poolScore != null ? scoreText(entry.poolScore) : '—';
            const isYou = isOwnSide(entry.entrantId, highlightSideId);
            return (
              <tr
                key={entry.entrantId}
                data-self-row={isYou ? '' : undefined}
                className={[
                  'border-b border-border last:border-0 hover:bg-background',
                  isYou ? 'bg-accent/5' : '',
                ].join(' ')}
              >
                <td className="px-4 py-2 text-center font-mono tabular-nums">
                  <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                    {medalFor(entry.place)}
                    {entry.place}
                  </span>
                </td>
                <td className="px-4 py-2">
                  <span className={isYou ? 'font-bold text-accent' : 'font-medium text-foreground'}>
                    <TeamChip colour={entry.colour} />
                    {sideName(entry.fighterName, teamHrefs?.[entry.entrantId])}
                  </span>
                  {isYou && <YouChip label={t('publicApp.me.hub.youChip')} />}
                  {entry.clubAbbrev && (
                    <span className="ml-2 rounded bg-border px-1.5 py-0.5 text-xs text-foreground-secondary">
                      {entry.clubAbbrev}
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 text-foreground-secondary">
                  {resultLabel(t, entry, maxRound)}
                </td>
                <td className="px-4 py-2 text-right font-mono tabular-nums text-foreground-secondary">
                  {poolScoreText}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function medalFor(place: number): string {
  if (place === 1) return '🥇';
  if (place === 2) return '🥈';
  if (place === 3) return '🥉';
  return '';
}

// Takes the translator: this runs at module scope, where no hook can be
// called, and the module-level `t` is permanently English.
function resultLabel(t: Translator, entry: FinalRankingEntry, maxRound: number): string {
  switch (entry.resultKind) {
    case 'champion':
      return t('publicApp.tournament.finalRanking.champion');
    case 'runnerUp':
      return t('publicApp.tournament.finalRanking.runnerUp');
    case 'third':
      return t('publicApp.tournament.finalRanking.third');
    case 'fourth':
      return t('publicApp.tournament.finalRanking.fourth');
    case 'round':
      return roundLabel(t, entry.eliminationRound ?? 0, maxRound);
    case 'pool':
      return t('publicApp.tournament.finalRanking.pools');
    case 'swiss':
      // Placed by the Swiss standings, not eliminated in a round — so the
      // label names the format rather than a bracket stage.
      return t('publicApp.tournament.finalRanking.swiss');
  }
}

/** Phase name for the round a fighter was eliminated in (deepest = Semi-finals). */
function roundLabel(t: Translator, round: number, maxRound: number): string {
  const remaining = maxRound - round;
  if (remaining <= 0) return t('publicApp.tournament.finalRanking.final');
  if (remaining === 1) return t('publicApp.tournament.finalRanking.semiFinals');
  if (remaining === 2) return t('publicApp.tournament.finalRanking.quarterFinals');
  return roundGroupName(`R${1 << (remaining + 1)}`, t);
}
