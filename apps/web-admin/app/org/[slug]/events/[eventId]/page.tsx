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
import { EventLogoCard } from './_components/EventLogoCard';
import { HallToday } from './_components/HallToday';
import { MetricCard, WorkshopMetricCards, type WorkshopTotals } from './_components/MetricCards';
import { ReadinessChip, ReadinessPanel } from './_components/ReadinessPanel';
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
import { EventZoneSelect } from '@/components/EventZoneSelect';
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

interface AIUsage {
  totalSpendEur: number;
  cap: number | null;
  remainingEur: number | null;
  callCount: number;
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
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [spendCap, setSpendCap] = useState<string>('');
  const [savingCap, setSavingCap] = useState(false);
  const [budgetOpen, setBudgetOpen] = useState(false);
  /** Null until it is read: the app's own zone would pass for the Event's. */
  const [timezone, setTimezone] = useState<string | null>(null);
  const [timezoneError, setTimezoneError] = useState<string | null>(null);
  const [timezoneAttempt, setTimezoneAttempt] = useState(0);
  const [savingTz, setSavingTz] = useState(false);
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

      const usageRes = await apiRequest<AIUsage>(apiUrl, `/api/v1/events/${eventId}/ai-usage`, {
        signal: controller.signal,
      });
      if (usageRes.ok) {
        setAiUsage(usageRes.data);
        setSpendCap(String(usageRes.data.cap ?? ''));
      }
    })();
    return () => controller.abort();
  }, [slug, eventId, apiUrl]);

  async function handleSaveCap() {
    if (!eventId) return;
    setSavingCap(true);
    try {
      const saved = await apiRequest(apiUrl, `/api/v1/events/${eventId}`, {
        method: 'PATCH',
        body: {
          aiSpendCapEur: (() => {
            const parsed = parseFloat(spendCap);
            return spendCap === '' || isNaN(parsed) ? null : parsed;
          })(),
        },
      });
      if (!saved.ok) {
        // The write had NO `.ok` check at all, so a refused cap left the field
        // showing the number the operator typed and the event running on the
        // old one.
        const message = failureMessage(saved, t, t('organizer.eventHub.spendCapSaveError'));
        if (message) setStatsError(message);
        return;
      }
      const usage = await apiRequest<AIUsage>(apiUrl, `/api/v1/events/${eventId}/ai-usage`);
      if (usage.ok) setAiUsage(usage.data);
    } finally {
      setSavingCap(false);
    }
  }

  // Load the event's current timezone for the settings picker.
  useEffect(() => {
    if (!eventId) return;
    const controller = new AbortController();
    void apiRequest<{ timezone?: string | null }>(apiUrl, `/api/v1/events/${eventId}`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setTimezone(r.data.timezone ?? 'Europe/Paris');
      setTimezoneError(r.ok ? null : failureMessage(r, t, t('organizer.eventHub.timezoneUnread')));
    });
    return () => controller.abort();
  }, [apiUrl, eventId, t, timezoneAttempt]);

  async function handleSaveTimezone(next: string) {
    const previous = timezone;
    setTimezone(next);
    setSavingTz(true);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/events/${eventId}`, {
        method: 'PATCH',
        body: { timezone: next },
      });
      if (r.ok) return;
      // The picker moves the moment it is clicked and the write had no `.ok`
      // check at all, so a refused change left the operator reading a timezone
      // the event is not in — and every schedule time under it is drawn from
      // this value.
      setTimezone(previous);
      const message = failureMessage(r, t, t('organizer.eventHub.timezoneSaveError'));
      if (message) setStatsError(message);
    } finally {
      setSavingTz(false);
    }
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
          {event?.status === 'running' && (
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
            <EventLogoCard
              apiUrl={apiUrl}
              eventId={eventId}
              label={t('organizer.eventHub.dashboard.logo')}
              logoUrl={event?.logoUrl ?? null}
              name={event?.name ?? ''}
              emptyLabel={t('organizer.events.logoEmpty')}
              uploadHint={t('organizer.events.uploadLogo')}
              replaceHint={t('organizer.events.logoReplace')}
              uploadingLabel={t('organizer.events.logoUploading')}
              tooLargeLabel={t('organizer.events.logoTooLarge')}
              wrongTypeLabel={t('organizer.events.logoWrongType')}
              failedLabel={t('organizer.events.logoUploadFailed')}
              onUploaded={() => reloadStats()}
              disabled={isReadOnly}
            />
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

      {aiEnabled && (
        <section className="mb-8 rounded-lg border border-border bg-surface shadow-sm">
          <button
            type="button"
            onClick={() => setBudgetOpen(!budgetOpen)}
            className="flex w-full items-center justify-between px-5 py-4 text-left text-xs font-semibold uppercase tracking-wider text-muted"
          >
            <span>{t('organizer.eventHub.aiBudget')}</span>
            <span className="text-muted">{budgetOpen ? 'UP' : 'DOWN'}</span>
          </button>

          {budgetOpen && (
            <div className="space-y-4 border-t border-border px-5 py-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex-1" htmlFor="aiSpendCap">
                  <span className="mb-1 block text-xs font-semibold text-muted">
                    {t('organizer.eventHub.spendCap')}
                  </span>
                  <input
                    id="aiSpendCap"
                    type="number"
                    aria-label={t('organizer.eventHub.spendCap')}
                    min="0"
                    step="0.01"
                    value={spendCap}
                    onChange={(e) => setSpendCap(e.target.value)}
                    placeholder={t('organizer.eventHub.noCap')}
                    className="w-full rounded-md border border-border px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void handleSaveCap()}
                  disabled={savingCap || isReadOnly}
                  title={isReadOnly ? t('organizer.deletionRequest.archivedReadOnly') : undefined}
                  className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:opacity-50"
                >
                  {savingCap ? t('organizer.eventHub.saving') : t('organizer.eventHub.save')}
                </button>
              </div>

              {aiUsage && (
                <div>
                  {aiUsage.cap !== null ? (
                    <>
                      <p className="mb-1 text-sm text-foreground-secondary">
                        {t('organizer.eventHub.budgetUsed', {
                          spent: aiUsage.totalSpendEur.toFixed(2),
                          cap: aiUsage.cap.toFixed(2),
                        })}
                      </p>
                      <div className="h-2 overflow-hidden rounded-full bg-border">
                        <div
                          className="h-full rounded-full bg-accent transition-all"
                          style={{
                            width: `${Math.min(100, (aiUsage.totalSpendEur / aiUsage.cap) * 100)}%`,
                          }}
                        />
                      </div>
                    </>
                  ) : (
                    <p className="text-sm text-muted">
                      {t('organizer.eventHub.budgetNoCap', {
                        spent: aiUsage.totalSpendEur.toFixed(2),
                        calls: aiUsage.callCount,
                      })}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="mb-8 rounded-lg border border-border bg-surface p-5 shadow-sm">
        <label className="block" htmlFor="eventTimezone">
          <span className="mb-1 block text-xs font-semibold uppercase tracking-wider text-muted">
            {t('organizer.eventHub.timezone')}
          </span>
          {timezone !== null && (
            <EventZoneSelect
              id="eventTimezone"
              value={timezone}
              disabled={savingTz || isReadOnly}
              onChange={(zone) => void handleSaveTimezone(zone)}
              className="mt-1 w-full max-w-xs rounded-md border border-border px-3 py-2 text-sm disabled:opacity-50"
            />
          )}
        </label>
        {timezone === null && timezoneError && (
          <ReadFailed message={timezoneError} onRetry={() => setTimezoneAttempt((n) => n + 1)} />
        )}
      </section>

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
