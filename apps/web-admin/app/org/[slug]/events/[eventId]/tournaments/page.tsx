'use client';

import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  StatusHelp,
  TournamentColorDot,
  statusPillClass,
  tournamentStatusSemantic,
  useConfirm,
  statusLabelKey,
} from '@myclash/ui';
import Link from 'next/link';
import { EventCrumb, OrgCrumb } from '@/components/Crumbs';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { computeWizardStep } from './new/_wizard/compute-wizard-step';
import { useEventStatus } from '../_hooks/useEventStatus';
import { useBusyRows } from '../_hooks/useBusyRows';
import { formatCountOfMax } from '../format-count-of-max';
import { EntrantCountLink } from '../_components/EntrantCountLink';
import { pillClassFor } from './_lib/pill-class-for';
import { statusChangeQuestion } from './_lib/status-change-question';
import { AttachToLeaguePanel } from './_components/AttachToLeaguePanel';
import { TournamentRowActions } from './_components/TournamentRowActions';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';

interface Tournament {
  id: string;
  slug: string;
  name: string;
  weapon: string | null;
  status: string;
  color: string | null;
  /** The highest step the creation wizard saved (`wizard_step`); null when it did not start it. */
  wizardStep: number | null;
  maxParticipants: number | null;
  maxWaitlist: number | null;
  /** Count of registered + checked_in registrations — drives the table's Registered column. */
  registered: number;
  /** A team Tournament wears the "Team" badge. */
  isTeam: boolean;
  /** A team Tournament's teams (`teamCount`, sent on its row only): its entrants, not `registered`. */
  teamCount: number;
  /** Venue each phase runs at (each pool round / swiss / bracket can differ) — drives the
   *  Venue(s) column. Finals run with the bracket, so they share its venue. */
  phaseVenues: {
    pools: Array<{ round: number; venue: { id: string; name: string } }>;
    swiss: { id: string; name: string } | null;
    bracket: { id: string; name: string } | null;
  };
}

/** Each pool round's venue, by round; a round with none is left out. */
function parsePoolVenues(value: unknown): Tournament['phaseVenues']['pools'] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const row = (entry ?? {}) as Record<string, unknown>;
    const venue = parsePhaseVenue(row['venue']);
    return venue && typeof row['round'] === 'number' ? [{ round: row['round'], venue }] : [];
  });
}

function parsePhaseVenue(value: unknown): { id: string; name: string } | null {
  if (value == null || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v['id'] !== 'string' || typeof v['name'] !== 'string') return null;
  return { id: v['id'], name: v['name'] };
}

function normalizeTournament(row: Record<string, unknown>): Tournament {
  return {
    id: String(row['id']),
    slug: String(row['slug'] ?? ''),
    name: String(row['name'] ?? ''),
    weapon: typeof row['weapon'] === 'string' ? row['weapon'] : null,
    status: String(row['status'] ?? 'draft'),
    color: typeof row['color'] === 'string' ? row['color'] : null,
    wizardStep: typeof row['wizard_step'] === 'number' ? row['wizard_step'] : null,
    maxParticipants: typeof row['max_participants'] === 'number' ? row['max_participants'] : null,
    maxWaitlist: typeof row['max_waitlist'] === 'number' ? row['max_waitlist'] : null,
    registered: typeof row['registered'] === 'number' ? row['registered'] : 0,
    isTeam: row['entrant_kind'] === 'team',
    teamCount: typeof row['teamCount'] === 'number' ? row['teamCount'] : 0,
    phaseVenues: {
      pools: parsePoolVenues(
        (row['phaseVenues'] as Record<string, unknown> | undefined)?.['pools'],
      ),
      swiss: parsePhaseVenue(
        (row['phaseVenues'] as Record<string, unknown> | undefined)?.['swiss'],
      ),
      bracket: parsePhaseVenue(
        (row['phaseVenues'] as Record<string, unknown> | undefined)?.['bracket'],
      ),
    },
  };
}

export default function EventTournamentsPage() {
  const params = useParams<{ slug: string; eventId: string }>();
  const { slug, eventId } = params;
  const apiUrl = getPublicApiUrl();
  const { t } = useI18n();
  const { isArchived, isReadOnly } = useEventStatus(eventId);
  const { confirm, confirmDialog } = useConfirm();

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  // "No Tournaments yet, create one" needs an answer that says so.
  const [listRead, setListRead] = useState(false);
  const [eventName, setEventName] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const { isBusy, setBusy } = useBusyRows();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Returns the failure rather than throwing it, so `load` renders the API's
  // own reason.
  const fetchTournaments = async (signal: AbortSignal) => {
    const r = await apiRequest<Array<Record<string, unknown>>>(
      apiUrl,
      `/api/v1/events/${eventId}/tournaments`,
      { signal },
    );
    return r.ok
      ? { rows: r.data.map(normalizeTournament), failure: undefined }
      : { rows: undefined, failure: r as ApiFailure };
  };

  const fetchEventName = async (signal: AbortSignal) => {
    // Silent: the header falls back to no name, and the list below reports.
    const r = await apiRequest<{ name?: string }>(apiUrl, `/api/v1/events/${eventId}`, { signal });
    return r.ok ? (r.data.name ?? '') : '';
  };

  const load = () => {
    const controller = new AbortController();
    setLoading(true);
    void fetchTournaments(controller.signal)
      .then((result) => {
        if (result.failure) {
          // No message is the unmount, or the load that replaced this one.
          const message = failureMessage(result.failure, t, t('organizer.tournaments.loadError'));
          if (message) setError(message);
          return;
        }
        setTournaments(result.rows);
        setListRead(true);
        setError(null);
      })
      .finally(() => setLoading(false));
    return controller;
  };

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([fetchTournaments(controller.signal), fetchEventName(controller.signal)])
      .then(([result, name]) => {
        setEventName(name);
        if (result.failure) {
          // No message is the unmount.
          const message = failureMessage(result.failure, t, t('organizer.tournaments.loadError'));
          if (message) setError(message);
          return;
        }
        setTournaments(result.rows);
        setListRead(true);
        setError(null);
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eventId, apiUrl]);

  async function changeStatus(tournament: Tournament, nextStatus: string) {
    if (nextStatus === tournament.status) return;
    const question = statusChangeQuestion(nextStatus, tournament.name, t);
    if (question && !(await confirm(question))) return;
    setBusy(tournament.id, true);
    setError(null);
    setNotice(null);
    try {
      const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournament.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      if (!r.ok) {
        // Publishing is refused by name — an unseeded bracket, a missing
        // ruleset — and that sentence used to be replaced by a generic one.
        const message = failureMessage(r, t, t('organizer.tournaments.saveError'));
        if (message) setError(message);
        return;
      }
      setNotice(t('organizer.tournaments.statusUpdated'));
      load();
    } finally {
      setBusy(tournament.id, false);
    }
  }

  return (
    <main className="mx-auto max-w-[110rem] p-6 lg:p-8">
      {(loading || !listRead || tournaments.length > 0) && (
        <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-sm text-muted">
              <OrgCrumb slug={slug} className="hover:text-accent" />
              <span>/</span>
              <EventCrumb
                slug={slug}
                eventId={eventId}
                className="hover:text-accent"
                fallback={eventName || t('organizer.shell.nav.eventOverview')}
              />
              <span>/</span>
              <span className="font-medium text-foreground">
                {t('organizer.shell.nav.tournaments')}
              </span>
            </div>
            <h1 className="mt-2 font-display font-bold text-2xl sm:text-3xl text-foreground">
              {t('organizer.tournaments.title')}
            </h1>
            <p className="mt-1 text-sm text-muted">
              {t('organizer.tournaments.description', { event: eventName || eventId })}
            </p>
          </div>
          {isArchived ? (
            <span
              title={t('organizer.deletionRequest.archivedReadOnly')}
              className="inline-flex w-fit items-center rounded-md bg-border px-5 py-2.5 text-sm font-semibold text-muted cursor-not-allowed"
            >
              {t('organizer.tournaments.create')}
            </span>
          ) : (
            <Link
              href={`/org/${slug}/events/${eventId}/tournaments/new`}
              className="inline-flex w-fit items-center rounded-md bg-accent px-5 py-2.5 text-sm font-semibold text-accent-foreground shadow-sm transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              {t('organizer.tournaments.create')}
            </Link>
          )}
        </div>
      )}

      {error && !listRead && !loading && <ReadFailed message={error} onRetry={() => void load()} />}
      {error && listRead && (
        <div className="mb-6 rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-6 rounded-md border border-success/30 bg-success/10 px-4 py-3 text-sm text-success">
          {notice}
        </div>
      )}

      <section
        className={
          loading ? 'overflow-hidden rounded-lg border border-border bg-surface shadow-sm' : ''
        }
      >
        {loading && (
          <div className="flex items-center gap-2 px-5 py-8 text-sm text-muted">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-accent" />
            {t('organizer.tournaments.loading')}
          </div>
        )}

        {!loading && listRead && tournaments.length === 0 && (
          <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
            <h2 className="mb-3 font-display font-semibold text-lg sm:text-xl text-foreground">
              {t('organizer.tournaments.emptyTitle')}
            </h2>
            <p className="mb-6 max-w-md text-sm text-muted">
              {t('organizer.tournaments.emptyDescription')}
            </p>
            <Link
              href={`/org/${slug}/events/${eventId}/tournaments/new`}
              className="rounded-md bg-accent px-6 py-2.5 text-sm font-semibold text-accent-foreground transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2"
            >
              {t('organizer.tournaments.create')}
            </Link>
          </div>
        )}

        {!loading && tournaments.length > 0 && (
          <DataTable className="min-w-full">
            <DataTableHead>
              <DataTableCell as="th">{t('organizer.tournaments.table.tournament')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.tournaments.table.weapon')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.tournaments.table.venues')}</DataTableCell>
              <DataTableCell as="th" className="text-center">
                {t('organizer.tournaments.table.registered')}
              </DataTableCell>
              <DataTableCell as="th">{t('organizer.tournaments.table.status')}</DataTableCell>
              <DataTableCell as="th">{t('organizer.tournaments.table.actions')}</DataTableCell>
            </DataTableHead>
            <tbody>
              {tournaments.map((tournament) => (
                <DataTableRow key={tournament.id}>
                  <DataTableCell>
                    <Link
                      href={`/org/${slug}/events/${eventId}/tournaments/${tournament.id}/settings#tournament`}
                      className={[
                        'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold hover:underline',
                        pillClassFor(tournament.color),
                      ].join(' ')}
                    >
                      <TournamentColorDot color={tournament.color} />
                      {tournament.name}
                    </Link>
                    {tournament.isTeam && (
                      <span
                        data-testid="team-badge"
                        className="ml-2 rounded-full border border-border px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-foreground-secondary"
                      >
                        {t('organizer.tournaments.kind.badge')}
                      </span>
                    )}
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {tournament.weapon ?? '-'}
                  </DataTableCell>
                  <DataTableCell className="text-foreground-secondary">
                    {tournament.phaseVenues.pools.length > 0 ||
                    tournament.phaseVenues.swiss ||
                    tournament.phaseVenues.bracket ? (
                      <div className="flex flex-col gap-0.5 text-xs">
                        {tournament.phaseVenues.pools.map(({ round, venue }) => (
                          <span key={round}>
                            {round === 1 && tournament.phaseVenues.pools.length === 1
                              ? t('organizer.tournaments.venuesEditor.poolsAt', {
                                  venue: venue.name,
                                })
                              : t('organizer.tournaments.venuesEditor.poolRoundAt', {
                                  round,
                                  venue: venue.name,
                                })}
                          </span>
                        ))}
                        {tournament.phaseVenues.swiss && (
                          <span>
                            {t('organizer.tournaments.venuesEditor.swissAt', {
                              venue: tournament.phaseVenues.swiss.name,
                            })}
                          </span>
                        )}
                        {tournament.phaseVenues.bracket && (
                          <span>
                            {t('organizer.tournaments.venuesEditor.bracketAt', {
                              venue: tournament.phaseVenues.bracket.name,
                            })}
                          </span>
                        )}
                      </div>
                    ) : (
                      '-'
                    )}
                  </DataTableCell>
                  <DataTableCell className="text-center font-mono text-sm tabular-nums text-foreground-secondary">
                    {tournament.isTeam ? (
                      <EntrantCountLink
                        tournament={{
                          id: tournament.id,
                          entrantKind: 'team',
                          entrantCount: tournament.teamCount,
                          maxParticipants: tournament.maxParticipants,
                        }}
                        base={`/org/${slug}/events/${eventId}`}
                        className="hover:text-accent hover:underline"
                      />
                    ) : (
                      formatCountOfMax(tournament.registered, tournament.maxParticipants)
                    )}
                  </DataTableCell>
                  <DataTableCell>
                    <span className="inline-flex items-center">
                      <select
                        value={tournament.status}
                        onChange={(event) => void changeStatus(tournament, event.target.value)}
                        disabled={isReadOnly || isBusy(tournament.id)}
                        aria-label={t('organizer.tournaments.status')}
                        className={[
                          statusPillClass(tournamentStatusSemantic(tournament.status), 'light', {
                            size: 'sm',
                          }),
                          'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
                        ].join(' ')}
                      >
                        {(['draft', 'published', 'running', 'completed', 'archived'] as const).map(
                          (status) => (
                            <option key={status} value={status}>
                              {t(statusLabelKey('tournament', status))}
                            </option>
                          ),
                        )}
                      </select>
                      <StatusHelp domain="tournament" status={tournament.status} t={t} />
                    </span>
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
                      onError={(message) => {
                        setError(message);
                        if (message === null) setNotice(null);
                      }}
                      onChanged={(message) => {
                        setNotice(message);
                        load();
                      }}
                      extra={(() => {
                        if (tournament.status !== 'draft') return null;
                        const wizardStep = computeWizardStep(tournament.wizardStep);
                        if (wizardStep === null) return null;
                        return (
                          <>
                            <Link
                              href={`/org/${slug}/events/${eventId}/tournaments/new?id=${tournament.id}&step=${wizardStep}`}
                              className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-accent-foreground hover:bg-accent-hover"
                            >
                              {t('organizer.tournaments.list.resumeSetup')}
                            </Link>
                            <span className="text-xs text-muted">
                              {t('admin.orgTournaments.draftStep', { step: wizardStep })}
                            </span>
                          </>
                        );
                      })()}
                    />
                  </DataTableCell>
                </DataTableRow>
              ))}
            </tbody>
          </DataTable>
        )}
      </section>

      {/* Shown on an archived Event too: a League link writes no row of it (ruling 224). */}
      {!loading && tournaments.length > 0 && (
        <div className="mt-6">
          <AttachToLeaguePanel eventId={eventId} />
        </div>
      )}

      {confirmDialog}
    </main>
  );
}
