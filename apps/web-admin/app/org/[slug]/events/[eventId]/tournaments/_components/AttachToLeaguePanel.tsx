'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useConfirm, statusLabel, statusPillTone, reviewStatusSemantic } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { kindRefusal } from '@/lib/named-refusal';
import { PageAlert, errorOutcome, successOutcome, type Outcome } from '@/components/PageAlert';
import { ReadFailed } from '@/components/ReadFailed';

const apiUrl = getPublicApiUrl();

interface League {
  id: string;
  name: string;
}

interface Tournament {
  id: string;
  name: string;
  /** A League takes individual Tournaments only (rulings 729, 981): a team one is not offered. */
  entrant_kind?: string;
}

const isTeam = (tournament: Tournament) => tournament.entrant_kind === 'team';

interface LeagueGroup {
  id: string;
  name: string;
}

interface Attachment {
  id: string;
  league_id: string;
  tournament_id: string;
  status: 'requested' | 'approved' | 'rejected';
  leagues: { id: string; name: string; season_year?: number | null } | null;
  league_groups: { id: string; name: string } | null;
  tournaments: { id: string; name: string } | null;
}

interface Props {
  eventId: string;
}

/**
 * Focused in-event affordance for attaching THIS event's tournaments to a
 * league. The standalone event-scoped leagues page was merged into the org
 * Leagues hub; this collapsible panel preserves the in-context workflow so an
 * organizer setting up an event can still request league attachments without
 * leaving the event workspace. Locale-aware (useI18n) — the retired page used
 * the EN-only static `t`.
 */
export function AttachToLeaguePanel({ eventId }: Props) {
  const { t } = useI18n();
  const { confirm, confirmDialog } = useConfirm();
  const [open, setOpen] = useState(false);
  const [leagues, setLeagues] = useState<League[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [leagueId, setLeagueId] = useState('');
  const [tournamentId, setTournamentId] = useState('');
  const [groups, setGroups] = useState<LeagueGroup[]>([]);
  const [groupId, setGroupId] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [busyDetach, setBusyDetach] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // The requests were not read: one may already be out, so a new one waits.
  const [attachmentsError, setAttachmentsError] = useState<string | null>(null);

  const loadAttachments = useCallback(async () => {
    const r = await apiRequest<Attachment[]>(
      apiUrl,
      `/api/v1/events/${eventId}/league-attachments`,
    );
    if (r.ok) setAttachments(r.data);
    setAttachmentsError(
      r.ok ? null : failureMessage(r, t, t('admin.leagues.myRequests.loadFailed')),
    );
  }, [eventId, t]);

  const load = useCallback(() => {
    // The second read sent NO credentials, so on a cross-origin API base URL
    // the tournament picker was empty and the panel said nothing. The seam
    // always sends them. Both reads were also cast straight off `.json()` with
    // no `.ok` check, which turned a refusal into a problem+json body rendered
    // as a list of leagues.
    void Promise.all([
      apiRequest<League[]>(apiUrl, '/api/v1/leagues/attachable'),
      apiRequest<Tournament[]>(apiUrl, `/api/v1/events/${eventId}/tournaments`),
    ]).then(([leagueRes, tournamentRes]) => {
      if (leagueRes.ok) {
        setLeagues(leagueRes.data);
        setLeagueId(leagueRes.data[0]?.id ?? '');
      }
      if (tournamentRes.ok) {
        setTournaments(tournamentRes.data);
        setTournamentId(tournamentRes.data.find((tour) => !isTeam(tour))?.id ?? '');
      }
      const failed = [leagueRes, tournamentRes].find((r) => !r.ok);
      if (failed && !failed.ok) {
        const message = failureMessage(failed, t, t('admin.leagues.loadError'));
        if (message) setOutcome(errorOutcome(message));
      }
    });
    void loadAttachments();
    setLoaded(true);
  }, [eventId, loadAttachments, t]);

  useEffect(() => {
    if (!open || loaded) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lazy fetch when the panel is first opened
    load();
  }, [open, loaded, load]);

  useEffect(() => {
    if (!leagueId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- clear dependent group selection when no league is chosen
      setGroups([]);
      setGroupId('');
      return;
    }
    const controller = new AbortController();
    // Silent: a league with no groups and a refused read both leave the group
    // picker empty, and the attach below works with no group.
    void apiRequest<LeagueGroup[]>(apiUrl, `/api/v1/leagues/${leagueId}/groups`, {
      signal: controller.signal,
    }).then((r) => {
      const rows = r.ok ? r.data : [];
      setGroups(rows);
      setGroupId(rows[0]?.id ?? '');
    });
    return () => controller.abort();
  }, [leagueId]);

  const tournamentStatusForLeague = useMemo(() => {
    const map = new Map<string, 'requested' | 'approved'>();
    for (const a of attachments) {
      if (a.league_id !== leagueId) continue;
      if (a.status === 'requested' || a.status === 'approved') map.set(a.tournament_id, a.status);
    }
    return map;
  }, [attachments, leagueId]);

  const submitBlocked = tournamentStatusForLeague.has(tournamentId);
  const selectedBlockedStatus = tournamentStatusForLeague.get(tournamentId);

  const submit = () => {
    setOutcome(null);
    void apiRequest(
      apiUrl,
      `/api/v1/admin/leagues/${leagueId}/tournaments/${tournamentId}/request`,
      { method: 'POST', body: { groupId: groupId || null } },
    ).then((r) => {
      if (!r.ok) {
        // `throw new Error()` with no message at all, replaced by one fixed
        // sentence — the API says which league or tournament refused, and why.
        const message = kindRefusal(r, t) ?? failureMessage(r, t, t('admin.leagues.requestError'));
        if (message) setOutcome(errorOutcome(message));
        // The list this page was read with offered it: it is out of date.
        void loadAttachments();
        return;
      }
      setOutcome(successOutcome(t('admin.leagues.requestSent')));
      void loadAttachments();
    });
  };

  const detach = async (attachment: Attachment) => {
    if (
      !(await confirm({
        confirmLabel: t('actions.confirm'),
        cancelLabel: t('actions.cancel'),
        title: t('admin.leagues.myRequests.leaveConfirm'),
        danger: true,
      }))
    )
      return;
    setOutcome(null);
    setBusyDetach(attachment.id);
    try {
      const r = await apiRequest(
        apiUrl,
        `/api/v1/admin/events/${eventId}/league-tournament-links/${attachment.id}`,
        { method: 'PATCH' },
      );
      if (!r.ok) {
        const message = failureMessage(r, t, t('admin.leagues.myRequests.detachError'));
        if (message) setOutcome(errorOutcome(message));
        return;
      }
      void loadAttachments();
    } finally {
      setBusyDetach(null);
    }
  };

  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 text-left"
      >
        <span>
          <span className="block text-sm font-semibold text-foreground">
            {t('admin.leagues.requestAttach')}
          </span>
          <span className="block text-xs text-muted">{t('admin.leagues.attachDescription')}</span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-accent">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="mt-4 space-y-6">
          <div className="max-w-xl">
            <label className="mb-1 block text-xs font-medium text-muted" htmlFor="attach-league">
              {t('admin.leagues.league')}
            </label>
            <select
              id="attach-league"
              className="mb-3 w-full rounded border border-border px-3 py-2 text-sm text-foreground"
              value={leagueId}
              onChange={(e) => setLeagueId(e.target.value)}
            >
              {leagues.map((league) => (
                <option key={league.id} value={league.id}>
                  {league.name}
                </option>
              ))}
            </select>

            <label
              className="mb-1 block text-xs font-medium text-muted"
              htmlFor="attach-tournament"
            >
              {t('admin.leagues.tournament')}
            </label>
            <select
              id="attach-tournament"
              className="mb-3 w-full rounded border border-border px-3 py-2 text-sm text-foreground"
              value={tournamentId}
              onChange={(e) => setTournamentId(e.target.value)}
            >
              {tournaments.map((tournament) => {
                const blocked = tournamentStatusForLeague.get(tournament.id);
                const suffix = isTeam(tournament)
                  ? ` — ${t('organizer.tournaments.kind.leagueIndividualOnly')}`
                  : blocked === 'requested'
                    ? ` ${t('admin.leagues.myRequests.alreadyRequested')}`
                    : blocked === 'approved'
                      ? ` ${t('admin.leagues.myRequests.alreadyAttached')}`
                      : '';
                return (
                  <option key={tournament.id} value={tournament.id} disabled={isTeam(tournament)}>
                    {tournament.name}
                    {suffix}
                  </option>
                );
              })}
            </select>

            {groups.length > 0 && (
              <>
                <label className="mb-1 block text-xs font-medium text-muted" htmlFor="attach-group">
                  {t('admin.leagues.myRequests.group')}
                </label>
                <select
                  id="attach-group"
                  className="mb-3 w-full rounded border border-border px-3 py-2 text-sm text-foreground"
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </>
            )}

            <button
              type="button"
              className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-50"
              onClick={submit}
              disabled={submitBlocked || !leagueId || !tournamentId || attachmentsError !== null}
            >
              {t('admin.leagues.submitRequest')}
            </button>
            {submitBlocked && (
              <p className="mt-2 text-xs text-muted">
                {selectedBlockedStatus === 'requested'
                  ? t('admin.leagues.myRequests.alreadyRequested')
                  : t('admin.leagues.myRequests.alreadyAttached')}
              </p>
            )}
            <PageAlert outcome={outcome} className="mt-3" />
          </div>

          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
              {t('admin.leagues.myRequests.existingTitle')}
            </h3>
            {attachmentsError && (
              <ReadFailed message={attachmentsError} onRetry={() => void loadAttachments()} />
            )}
            {attachments.length === 0 && attachmentsError ? null : attachments.length === 0 ? (
              <p className="text-sm text-muted">{t('admin.leagues.myRequests.empty')}</p>
            ) : (
              <ul className="space-y-2">
                {attachments.map((a) => {
                  const canDetach = a.status === 'requested' || a.status === 'approved';
                  return (
                    <li
                      key={a.id}
                      className="flex items-center justify-between gap-4 rounded-lg border border-border px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">
                          {a.tournaments?.name ?? '—'} → {a.leagues?.name ?? '—'}
                        </p>
                        {a.league_groups?.name && (
                          <p className="text-xs text-muted">
                            {t('admin.leagues.myRequests.group')}: {a.league_groups.name}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${statusPillTone(reviewStatusSemantic(a.status), 'light').className}`}
                        >
                          {statusLabel('leagueAttachment', a.status, t)}
                        </span>
                        {canDetach && (
                          <button
                            type="button"
                            onClick={() => void detach(a)}
                            disabled={busyDetach === a.id}
                            className="rounded-md border border-border px-2.5 py-1 text-xs hover:bg-background disabled:opacity-50"
                          >
                            {a.status === 'requested'
                              ? t('admin.leagues.myRequests.withdraw')
                              : t('admin.leagues.myRequests.leaveLeague')}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
      {confirmDialog}
    </section>
  );
}
