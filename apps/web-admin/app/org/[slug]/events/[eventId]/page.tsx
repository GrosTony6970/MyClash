'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  StatusHelp,
  TournamentColorDot,
  formatCountryName,
  statusPillTone,
  tournamentStatusSemantic,
  useConfirm,
  statusLabel,
  statusLabelKey,
} from '@myclash/ui';
import {
  calendarGapBetweenDays,
  formatCalendarGap,
  formatDayCount,
  localeToBcp47,
  type AppLocale,
} from '@myclash/time';
import { useI18n } from '@myclash/next-i18n/client';
import { statusToggle, type EventKind } from '@myclash/types';
import { TournamentQueryPanel } from './TournamentQueryPanel';
import { useEventStatus } from './_hooks/useEventStatus';
import { useBusyRows } from './_hooks/useBusyRows';
import { RequestDeletionModal } from '../_components/RequestDeletionModal';
import { HallToday } from './_components/HallToday';
import { MetricCard, WorkshopMetricCards, type WorkshopTotals } from './_components/MetricCards';
import { ReadinessChip, ReadinessPanel } from './_components/ReadinessPanel';
import type { AIUsage } from './_settings/AiSpendField';
import { EventSettings } from './_settings/EventSettings';
import { PublishReadinessDialog } from './_components/PublishReadinessDialog';
import { EntrantCountLink } from './_components/EntrantCountLink';
import type { EntrantKind } from './tournaments/_shared/entrant-kind';
import { formatCountOfMax } from './format-count-of-max';
import { eventVisibility } from './event-visibility';
import { isOutstanding, type ReadinessReport } from './readiness-copy';
import { statusChangeQuestion } from './tournaments/_lib/status-change-question';
import { TournamentRowActions } from './tournaments/_components/TournamentRowActions';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { visibilityFailureMessage } from '@/lib/event-status-refusal';
import { closeEventQuestion } from '@/lib/close-event';
import { withTournament } from '@/lib/tournament-choice';
import { ReadFailed } from '@/components/ReadFailed';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';

interface Tournament {
  id: string;
  slug: string;
  name: string;
  status: string;
  color?: string | null;
  rulesetCode?: string | null;
  poolCount?: number;
  /** Configured Swiss round count; null when the tournament has no Swiss phase. */
  swissRoundCount?: number | null;
  bracketSize?: number | null;
  eliminationType?: string | null;
}

interface EventInfo {
  id: string;
  name: string;
  slug: string;
  status: string;
  startDate: string | null;
  endDate: string | null;
  city: string | null;
  country: string | null;
  logoUrl: string | null;
  eventKind: EventKind;
}

interface DashboardStats {
  event: EventInfo;
  totals: {
    tournaments: number;
    registeredFighters: number;
    waitlistedFighters: number;
    maxParticipants: number | null;
    maxWaitlist: number | null;
    uniqueFighters: number;
    uniqueReferees: number;
    clubsRepresented: number;
  };
  workshops: WorkshopTotals;
  tournaments: Array<
    Tournament & {
      /** Individual Fighters or teams: a team Tournament's `entrantCount` counts its teams. */
      entrantKind: EntrantKind;
      entrantCount: number;
      waitlistedCount: number;
      maxParticipants: number | null;
      maxWaitlist: number | null;
      assignedRefereeCount: number;
    }
  >;
}

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatDate(value: string | null, locale: AppLocale): string {
  const date = parseDate(value);
  return date ? date.toLocaleDateString(localeToBcp47(locale)) : '-';
}

function durationDays(start: string | null, end: string | null): number {
  const startDate = parseDate(start);
  const endDate = parseDate(end);
  if (!startDate || !endDate) return 0;
  const diff = Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000);
  return Math.max(1, diff + 1);
}

/**
 * An Event under way is closed by hand. One that is completed with a Tournament still open is a close
 * that stopped half way: the server finishes it when it is asked again, and the settings below send
 * nothing for a status that is already stored.
 */
function mayClose(status: string, tournaments: Tournament[]): boolean {
  if (status === 'running') return true;
  const open = tournaments.some((t) => t.status === 'published' || t.status === 'running');
  return status === 'completed' && open;
}

/** The viewer's own calendar day as `YYYY-MM-DD`, to diff against a date-only start. */
function localDay(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function EventDetailPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { t, locale } = useI18n();
  const { isArchived, isReadOnly } = useEventStatus(eventId);
  // A Workshops-only club sees no Tournaments card, no Tournaments table, Workshop cards in place
  // of the fighter and referee cards, and no AI question panel (ruling 566).
  const selected = useOrganizerSelectedEvent();
  const showTournaments = selected.menuProfile !== 'workshops';
  // Ruling 82: the SWISS column only when a Tournament uses Swiss. Null (no Tournament yet, or the
  // list not read) shows it: nothing to hide by.
  const showSwiss = selected.currentEvent?.phaseUses?.swiss ?? true;
  const [showDeletionModal, setShowDeletionModal] = useState(false);
  const { confirm, confirmDialog } = useConfirm();

  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<ReadinessReport | null>(null);
  const [readinessError, setReadinessError] = useState<string | null>(null);
  const [publishConfirm, setPublishConfirm] = useState(false);
  const { isBusy, setBusy } = useBusyRows();
  const [tournamentError, setTournamentError] = useState<string | null>(null);
  const [visibilityBusy, setVisibilityBusy] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(false);
  /** Whether the club has an AI key is known, or will not be: the AI panel is drawn, or never. */
  const [aiRead, setAiRead] = useState(false);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [now] = useState(() => Date.now());

  const reloadStats = (signal?: AbortSignal) => {
    const init = signal ? { signal } : {};
    return Promise.all([
      apiRequest<DashboardStats>(apiUrl, `/api/v1/events/${eventId}/dashboard-stats`, init),
      apiRequest<Tournament[]>(apiUrl, `/api/v1/events/${eventId}/tournaments`, init),
    ]).then(([statsRes, tourRes]) => {
      if (!statsRes.ok) {
        // No message is the unmount, or the reload that replaced this one.
        const message = failureMessage(statsRes, t, t('organizer.eventHub.dashboard.loadError'));
        if (message) setStatsError(message);
        return;
      }
      setStats(statsRes.data);
      if (tourRes.ok) setTournaments(tourRes.data);
      setStatsError(null);
    });
  };

  // Readiness is its own request so a slow or failing checklist never delays
  // the numbers, and vice versa.
  const reloadReadiness = (signal?: AbortSignal) =>
    apiRequest<ReadinessReport>(apiUrl, `/api/v1/events/${eventId}/readiness`, {
      ...(signal ? { signal } : {}),
    }).then((r) => {
      if (r.ok) {
        setReadiness(r.data);
        setReadinessError(null);
        return;
      }
      const message = failureMessage(r, t, t('organizer.readiness.loadError'));
      if (message) setReadinessError(message);
    });

  useEffect(() => {
    const controller = new AbortController();
    void reloadStats(controller.signal);
    void reloadReadiness(controller.signal);
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, apiUrl, t]);

  async function changeTournamentStatus(tournamentId: string, name: string, status: string) {
    const question = statusChangeQuestion(status, name, t);
    if (question && !(await confirm(question))) return;
    setBusy(tournamentId, true);
    setTournamentError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}`, {
        method: 'PATCH',
        body: { status },
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.eventHub.dashboard.statusUpdateError'));
        if (message) setTournamentError(message);
        return;
      }
      await reloadStats();
    } finally {
      setBusy(tournamentId, false);
    }
  }

  async function toggleTournamentVisibility(tournament: Tournament) {
    // The switch's one rule (`statusToggle`): draft ↔ published. Other statuses leave the
    // toggle disabled.
    const target = statusToggle(tournament.status);
    if (!target) return;
    const mode = target === 'published' ? 'publish' : 'unpublish';
    setBusy(tournament.id, true);
    setTournamentError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournament.id}/${mode}`, {
        method: 'POST',
      });
      if (!r.ok) {
        // A Tournament that started since the page read it is refused
        // (`tournament_status_changed`): said with its status now, in the reader's language.
        const message = visibilityFailureMessage(
          r,
          t,
          t('organizer.eventHub.dashboard.visibilityError'),
        );
        if (message) setTournamentError(message);
        return;
      }
      await reloadStats();
    } finally {
      setBusy(tournament.id, false);
    }
  }

  const outstandingChecks = readiness?.checks.filter(isOutstanding).length ?? 0;

  /**
   * Publishing with outstanding readiness items warns first; unpublishing and
   * a clean checklist go straight through. The warning never blocks — the
   * dialog's primary action is "publish anyway".
   */
  function requestVisibilityToggle() {
    const event = stats?.event;
    if (!event) return;
    const { mode } = eventVisibility(event);
    if (!mode) return; // only draft ↔ published is toggleable
    if (mode === 'publish' && readiness && outstandingChecks > 0) {
      setPublishConfirm(true);
      return;
    }
    void applyVisibilityToggle();
  }

  async function applyVisibilityToggle() {
    const event = stats?.event;
    if (!event) return;
    const { mode } = eventVisibility(event);
    if (!mode) return;
    setVisibilityBusy(true);
    setStatsError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}/${mode}`, { method: 'POST' });
      if (!r.ok) {
        const message = visibilityFailureMessage(r, t, t('organizer.events.visibilityError'));
        if (message) setStatsError(message);
        return;
      }
      await Promise.all([reloadStats(), reloadReadiness()]);
    } finally {
      setVisibilityBusy(false);
      // Closed on failure too: the error banner sits behind the dialog, so
      // leaving it open would show a spinner stopping and nothing else.
      setPublishConfirm(false);
    }
  }

  async function closeEvent(name: string) {
    if (!(await confirm(await closeEventQuestion(eventId, name, t)))) return;
    setVisibilityBusy(true);
    setStatsError(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}`, {
        method: 'PATCH',
        body: { status: 'completed' },
      });
      if (!r.ok) {
        const message = failureMessage(r, t, t('organizer.closeEvent.failed'));
        if (message) setStatsError(message);
        return;
      }
      // Every page of the Event reads its status from the club's list.
      void selected.refetchEvents();
      await Promise.all([reloadStats(), reloadReadiness()]);
    } finally {
      setVisibilityBusy(false);
    }
  }

  async function reloadAiUsage(signal?: AbortSignal) {
    const path = `/api/v1/events/${eventId}/ai-usage`;
    const usage = await apiRequest<AIUsage>(apiUrl, path, signal ? { signal } : {});
    if (usage.ok) setAiUsage(usage.data);
  }

  useEffect(() => {
    const controller = new AbortController();
    // AI status is optional on this dashboard: every read here stays silent on
    // a refusal and the card simply does not appear.
    void (async () => {
      const orgRes = await apiRequest<{ id: string }>(
        apiUrl,
        `/api/v1/organizations/slug/${slug}`,
        { signal: controller.signal },
      );
      if (!orgRes.ok) return;

      const aiRes = await apiRequest<{
        provider: string;
        hasKey: boolean;
        updatedAt: string;
      } | null>(apiUrl, `/api/v1/organizations/${orgRes.data.id}/ai-settings`, {
        signal: controller.signal,
      });
      if (aiRes.ok && aiRes.data !== null) setAiEnabled(true);
      await reloadAiUsage(controller.signal);
    })().finally(() => setAiRead(true));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug, eventId, apiUrl]);

  /** The settings below were saved: their name, dates and status stand elsewhere on this page. */
  function onSettingsSaved() {
    // Every page of the Event reads its status from the club's list.
    void selected.refetchEvents();
    void Promise.all([reloadStats(), reloadReadiness(), reloadAiUsage()]);
  }

  const event = stats?.event;
  // The numbers did not come and none are on screen: the club's Event list may still know the name.
  const unread = !stats && statsError !== null;
  const eventName = event
    ? event.name?.trim() || t('organizer.eventHub.untitledEvent')
    : selected.currentEvent?.name || t('organizer.eventCompensation.event');
  const vis = event ? eventVisibility(event) : null;
  // Both sides are calendar days, so the gap is diffed day-to-day rather than
  // instant-to-midnight — which is what makes "starts today" exact all day.
  const startGap = useMemo(
    () => calendarGapBetweenDays(localDay(now), event?.startDate ?? null),
    [event, now],
  );
  const liveState =
    event?.status === 'completed'
      ? t('organizer.eventHub.dashboard.completed')
      : event?.status === 'running'
        ? t('organizer.eventHub.dashboard.live')
        : startGap === null
          ? '-'
          : startGap.direction === 0
            ? t('organizer.eventHub.dashboard.startsToday')
            : startGap.direction > 0
              ? t('organizer.eventHub.dashboard.daysUntil', {
                  span: formatCalendarGap(startGap, locale),
                })
              : t('organizer.eventHub.dashboard.startedAgo', {
                  span: formatCalendarGap(startGap, locale),
                });

  return (
    <main className="mx-auto max-w-[110rem] p-6 lg:p-8">
      <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2 text-sm text-muted">
            <Link href={`/org/${slug}`} className="hover:text-accent">
              {t('organizer.eventHub.backToOrg')}
            </Link>
            <span>/</span>
            {event || unread ? (
              <span className="font-medium text-foreground">{eventName}</span>
            ) : (
              <span
                aria-hidden="true"
                className="inline-block h-4 w-32 motion-safe:animate-pulse rounded bg-border"
              />
            )}
          </div>
          {event || unread ? (
            <h1 className="mt-3 font-display font-bold text-2xl sm:text-3xl text-foreground">
              {eventName}
            </h1>
          ) : (
            <span
              aria-label={t('organizer.eventHub.loadingEvent')}
              className="mt-3 inline-block h-8 w-64 motion-safe:animate-pulse rounded-md bg-border"
            />
          )}
          {event && (
            <p className="mt-1 text-sm text-muted">
              {(() => {
                const place = [event.city, formatCountryName(event.country, locale)]
                  .filter(Boolean)
                  .join(', ');
                return place ? `${place} - ` : '';
              })()}
              {formatDate(event.startDate, locale)}
              {event.startDate !== event.endDate ? ` - ${formatDate(event.endDate, locale)}` : ''}
            </p>
          )}
        </div>
        <div className="flex w-fit flex-wrap items-center gap-2">
          {readiness && <ReadinessChip level={readiness.worst} />}
          {event?.status && (
            <span className="inline-flex items-center">
              <span
                className={`w-fit rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.14em] ${
                  statusPillTone(tournamentStatusSemantic(event.status), 'light').className
                }`}
              >
                {statusLabel('event', event.status, t)}
              </span>
              <StatusHelp domain="event" status={event.status} t={t} />
            </span>
          )}
          {event && mayClose(event.status, tournaments) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={visibilityBusy}
              onClick={() => void closeEvent(eventName)}
            >
              {t('organizer.closeEvent.button')}
            </Button>
          )}
        </div>
      </div>

      {statsError && stats && (
        <div className="mb-6 rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
          {statsError}
        </div>
      )}
      {statsError && !stats && (
        <div className="mb-6">
          <ReadFailed message={statsError} onRetry={() => void reloadStats()} />
        </div>
      )}

      {event?.status === 'running' && (
        <HallToday
          slug={slug}
          eventId={eventId}
          reviews={Number(
            readiness?.checks.find((check) => check.key === 'penaltyReviews')?.values?.['count'] ??
              0,
          )}
        />
      )}

      {/* No table and no numbers before the read: "Tournaments (0)" is not true of an unread Event. */}
      {showTournaments && stats && (
        <section className="mb-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display font-semibold text-lg sm:text-xl text-foreground">
              {t('organizer.eventHub.dashboard.tournamentsSection', {
                count: stats.totals.tournaments,
              })}
            </h2>
            {isArchived ? (
              <Button
                type="button"
                variant="primary"
                disabled
                title={t('organizer.deletionRequest.archivedReadOnly')}
              >
                {t('organizer.tournaments.create')}
              </Button>
            ) : (
              <Button asChild variant="primary">
                <Link href={`/org/${slug}/events/${eventId}/tournaments/new`}>
                  {t('organizer.tournaments.create')}
                </Link>
              </Button>
            )}
          </div>
          {tournamentError && (
            <div className="mb-3 rounded-md border border-danger/30 bg-danger/10 px-4 py-2 text-sm text-danger">
              {tournamentError}
            </div>
          )}
          <DataTable>
            <DataTableHead>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.tournament')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.registered')}</DataTableCell>
              <DataTableCell as="th">
                {t('organizer.eventHub.dashboard.assignedReferees')}
              </DataTableCell>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.colPools')}</DataTableCell>
              {showSwiss && (
                <DataTableCell as="th">{t('organizer.eventHub.dashboard.colSwiss')}</DataTableCell>
              )}
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.colBracket')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.colElim')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.colRuleset')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.eventHub.dashboard.status')}</DataTableCell>
              <DataTableCell as="th">
                {t('organizer.eventHub.dashboard.visibilityColumn')}
              </DataTableCell>
              <DataTableCell as="th">{t('organizer.tournaments.table.actions')}</DataTableCell>
            </DataTableHead>
            <tbody>
              {stats.tournaments.length === 0 && (
                <tr>
                  <td colSpan={showSwiss ? 11 : 10} className="px-4 py-6 text-center text-muted">
                    {t('organizer.eventHub.dashboard.noTournaments')}
                  </td>
                </tr>
              )}
              {stats.tournaments.map((tournament) => {
                const settingsHref = `/org/${slug}/events/${eventId}/tournaments/${tournament.id}/settings`;
                const cellLinkClass =
                  'block w-full text-foreground-secondary hover:text-accent hover:underline';
                const canToggleVisibility = statusToggle(tournament.status) !== null;
                return (
                  <DataTableRow key={tournament.id}>
                    <DataTableCell className="font-semibold text-foreground">
                      <Link
                        href={settingsHref}
                        className="inline-flex items-center gap-1.5 hover:text-accent hover:underline"
                      >
                        <TournamentColorDot color={tournament.color} />
                        {tournament.name}
                      </Link>
                    </DataTableCell>
                    <DataTableCell>
                      <EntrantCountLink
                        tournament={tournament}
                        base={`/org/${slug}/events/${eventId}`}
                        className={cellLinkClass}
                      />
                    </DataTableCell>
                    <DataTableCell>
                      <Link
                        href={`/org/${slug}/events/${eventId}/referees`}
                        className={cellLinkClass}
                      >
                        {tournament.assignedRefereeCount}
                      </Link>
                    </DataTableCell>
                    <DataTableCell>
                      <Link
                        href={withTournament(`/org/${slug}/events/${eventId}/pools`, tournament.id)}
                        className={cellLinkClass}
                      >
                        {tournament.poolCount ?? 0}
                      </Link>
                    </DataTableCell>
                    {showSwiss && (
                      <DataTableCell>
                        <Link
                          href={withTournament(
                            `/org/${slug}/events/${eventId}/swiss`,
                            tournament.id,
                          )}
                          className={cellLinkClass}
                        >
                          {tournament.swissRoundCount
                            ? t('organizer.eventHub.dashboard.swissRounds', {
                                count: tournament.swissRoundCount,
                              })
                            : '—'}
                        </Link>
                      </DataTableCell>
                    )}
                    <DataTableCell>
                      <Link
                        href={withTournament(
                          `/org/${slug}/events/${eventId}/bracket`,
                          tournament.id,
                        )}
                        className={cellLinkClass}
                      >
                        {tournament.bracketSize ?? '—'}
                      </Link>
                    </DataTableCell>
                    <DataTableCell className="text-muted">
                      {tournament.eliminationType === 'single_elim'
                        ? t('organizer.eventHub.dashboard.elimSingle')
                        : tournament.eliminationType === 'double_elim'
                          ? t('organizer.eventHub.dashboard.elimDouble')
                          : '—'}
                    </DataTableCell>
                    <DataTableCell mono>
                      <Link href={settingsHref} className="hover:text-accent hover:underline">
                        {tournament.rulesetCode ?? '—'}
                      </Link>
                    </DataTableCell>
                    <DataTableCell>
                      <select
                        aria-label={t('organizer.eventHub.dashboard.status')}
                        value={tournament.status}
                        disabled={isBusy(tournament.id) || isReadOnly}
                        onChange={(ev) =>
                          void changeTournamentStatus(
                            tournament.id,
                            tournament.name,
                            ev.target.value,
                          )
                        }
                        className="rounded-md border border-border bg-surface px-2 py-1 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {(['draft', 'published', 'running', 'completed', 'archived'] as const).map(
                          (status) => (
                            <option key={status} value={status}>
                              {t(statusLabelKey('tournament', status))}
                            </option>
                          ),
                        )}
                      </select>
                    </DataTableCell>
                    <DataTableCell>
                      <button
                        type="button"
                        aria-label={
                          tournament.status === 'draft'
                            ? t('organizer.eventHub.dashboard.setPublic')
                            : t('organizer.eventHub.dashboard.setDraft')
                        }
                        title={
                          tournament.status === 'draft'
                            ? t('organizer.eventHub.dashboard.setPublic')
                            : tournament.status === 'published'
                              ? t('organizer.eventHub.dashboard.setDraft')
                              : statusLabel('tournament', tournament.status, t)
                        }
                        disabled={!canToggleVisibility || isBusy(tournament.id) || isReadOnly}
                        onClick={() => void toggleTournamentVisibility(tournament)}
                        className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {tournament.status === 'draft' ? (
                          <span aria-hidden="true" className="text-muted">
                            ◌
                          </span>
                        ) : tournament.status === 'published' ? (
                          <span aria-hidden="true" className="text-success">
                            ●
                          </span>
                        ) : (
                          <span aria-hidden="true" className="text-muted">
                            —
                          </span>
                        )}
                        {tournament.status === 'draft'
                          ? t('organizer.eventHub.dashboard.visibilityDraft')
                          : tournament.status === 'published'
                            ? t('organizer.eventHub.dashboard.visibilityPublic')
                            : statusLabel('tournament', tournament.status, t)}
                      </button>
                    </DataTableCell>
                    <DataTableCell>
                      <TournamentRowActions
                        tournament={tournament}
                        slug={slug}
                        eventId={eventId}
                        isArchived={isArchived}
                        isReadOnly={isReadOnly}
                        busy={isBusy(tournament.id)}
                        onBusyChange={(busy) => setBusy(tournament.id, busy)}
                        onError={setTournamentError}
                        // The table redraws from the server's answer; the readiness
                        // checklist counts Tournaments, so it reloads too.
                        onChanged={async () => {
                          await Promise.all([reloadStats(), reloadReadiness()]);
                        }}
                      />
                    </DataTableCell>
                  </DataTableRow>
                );
              })}
            </tbody>
          </DataTable>
        </section>
      )}

      <div className="mb-8 grid items-start gap-4 empty:hidden lg:grid-cols-2">
        {event && vis && (
          <div className="rounded-lg border border-border bg-surface p-4 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {t('organizer.events.visibilityCardTitle')}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {vis.isPublic
                    ? t('organizer.events.visibilityPublicHint')
                    : t('organizer.events.visibilityHiddenHint')}
                </p>
                {!vis.canToggle && (
                  <p className="mt-1 text-xs text-warning">
                    {t('organizer.events.visibilityLocked', {
                      status: statusLabel('event', event.status, t),
                    })}
                  </p>
                )}
              </div>
              <div className="flex flex-shrink-0 items-center gap-3">
                <span className="text-sm font-semibold text-foreground-secondary">
                  {vis.isPublic
                    ? t('organizer.events.visibilityPublic')
                    : t('organizer.events.visibilityHidden')}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={vis.isPublic}
                  aria-label={
                    vis.isPublic ? t('organizer.events.setDraft') : t('organizer.events.setPublic')
                  }
                  disabled={!vis.canToggle || isReadOnly || visibilityBusy}
                  onClick={() => requestVisibilityToggle()}
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                    vis.isPublic ? 'bg-success' : 'bg-border'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-block h-5 w-5 transform rounded-full bg-surface shadow transition-transform ${
                      vis.isPublic ? 'translate-x-5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>
        )}
        <ReadinessPanel report={readiness} error={readinessError} slug={slug} eventId={eventId} />
      </div>

      {readiness && (
        <PublishReadinessDialog
          open={publishConfirm}
          report={readiness}
          busy={visibilityBusy}
          onCancel={() => setPublishConfirm(false)}
          onConfirm={() => void applyVisibilityToggle()}
        />
      )}

      {stats && (
        <section className="mb-8">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">
                {t('organizer.eventHub.dashboard.title')}
              </h2>
              <p className="mt-1 text-sm text-muted">
                {t('organizer.eventHub.dashboard.description')}
              </p>
            </div>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              label={t('organizer.eventHub.dashboard.startDate')}
              value={formatDate(event?.startDate ?? null, locale)}
              detail={formatDayCount(
                durationDays(event?.startDate ?? null, event?.endDate ?? null),
                locale,
              )}
            />
            <MetricCard
              label={t('organizer.eventHub.dashboard.endDate')}
              value={formatDate(event?.endDate ?? null, locale)}
              detail={liveState}
            />
            {showTournaments ? (
              <>
                <MetricCard
                  label={t('organizer.eventHub.dashboard.participants')}
                  value={formatCountOfMax(
                    stats.totals.registeredFighters,
                    stats.totals.maxParticipants,
                  )}
                />
                <MetricCard
                  label={t('organizer.eventHub.dashboard.uniqueFighters')}
                  value={String(stats.totals.uniqueFighters)}
                />
                <MetricCard
                  label={t('organizer.eventHub.dashboard.waitlist')}
                  value={formatCountOfMax(
                    stats.totals.waitlistedFighters,
                    stats.totals.maxWaitlist,
                  )}
                />
              </>
            ) : (
              <WorkshopMetricCards totals={stats.workshops} />
            )}
            <MetricCard
              label={t('organizer.eventHub.dashboard.clubs')}
              value={String(stats.totals.clubsRepresented)}
            />
            {showTournaments && (
              <MetricCard
                label={t('organizer.eventHub.dashboard.uniqueReferees')}
                value={String(stats.totals.uniqueReferees)}
              />
            )}
            <MetricCard
              label={t('organizer.eventHub.dashboard.countdown')}
              value={liveState}
              detail={t('organizer.eventHub.dashboard.visibility', {
                status: event?.status ?? '-',
              })}
            />
          </div>
        </section>
      )}

      {aiEnabled && showTournaments && (
        <TournamentQueryPanel apiUrl={apiUrl} tournaments={tournaments} readOnly={isReadOnly} />
      )}

      <EventSettings
        eventId={eventId}
        status={event?.status}
        pageReady={
          (stats !== null || unread) && (readiness !== null || readinessError !== null) && aiRead
        }
        aiUsage={aiEnabled ? aiUsage : undefined}
        onSaved={onSettingsSaved}
      />

      <section className="mb-8">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.printPack.title')}
        </h2>
        <div className="rounded-lg border border-border bg-surface p-4 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-foreground-secondary">
              {t('organizer.printPack.description')}
            </p>
            <Link
              href={`/org/${slug}/events/${eventId}/print`}
              className="shrink-0 rounded-md border border-border px-3 py-2 text-sm font-semibold text-foreground hover:border-accent"
            >
              {t('organizer.printPack.title')}
            </Link>
          </div>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted">
          {t('organizer.eventHub.archiveTitle')}
        </h2>
        <div className="rounded-lg border border-border bg-surface p-4 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-foreground-secondary">
              {t('organizer.archive.description')}
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              {!isArchived && (
                <Link
                  href={`/org/${slug}/events/${eventId}/archive`}
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/20"
                >
                  {t('organizer.archive.open')}
                </Link>
              )}
              {isArchived && (
                <button
                  type="button"
                  onClick={() => setShowDeletionModal(true)}
                  className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/20"
                >
                  {t('organizer.deletionRequest.requestDeletion')}
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      {confirmDialog}

      {showDeletionModal && (
        <RequestDeletionModal
          targetType="event"
          targetId={eventId}
          targetLabel={event?.name ?? eventId}
          onSuccess={() => setShowDeletionModal(false)}
          onClose={() => setShowDeletionModal(false)}
        />
      )}
    </main>
  );
}
