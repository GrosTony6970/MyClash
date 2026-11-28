'use client';

/**
 * DeleteParticipantModal — pre-flight + force-delete UX for the three
 * delete surfaces on the persons page (per-row Delete, per-tournament
 * Unassign, Bulk Delete).
 *
 * On open it fans out `GET /events/:eventId/persons/:personId/assignments`
 * (with an optional `tournamentId` filter) per selected person so the
 * operator can see exactly where the participant is plumbed in before
 * confirming. Blocking matches — running / paused / completed / forfeit
 * / disqualified — render red and exempt the row from the force-delete
 * batch (skip-blocked semantics).
 *
 * On confirm:
 *   - tournamentId present  → POST /registrations/:id/force-delete per
 *                             reg in scope (the per-tournament path).
 *   - tournamentId absent   → DELETE /persons/:id?force=true&eventId=…
 *                             (the per-row / bulk paths).
 *
 * Backend rejects with 409 if a blocking match snuck in between probe
 * and confirm; the error message bubbles into the toast caller.
 */

import { useEffect, useMemo, useState } from 'react';

import type { AssignmentReport, TeamSeat } from '@myclash/types/person-assignments';
import { Modal, boutName, statusLabel } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { personInTeamMessage } from './person-in-team';
import { TournamentAfter } from './TournamentAfter';

export interface PersonSummary {
  id: string;
  displayName: string;
}

export interface ScopedRegistration {
  registrationId: string;
  personId: string;
  tournamentId: string;
}

/** A row that didn't get deleted, with the reason the operator needs
 *  to see. Reasons come from two places:
 *  1. Client-side: rows pre-flagged as having a blocking match by the
 *     assignments probe.
 *  2. Server-side: the BE's response body `message` when the
 *     force-delete POST (or whole-event DELETE) returns non-2xx. */
export interface SkippedRow {
  name: string;
  reason: string;
}

interface Props {
  apiUrl: string;
  eventId: string;
  persons: PersonSummary[];
  /** Optional. When set, every probe and force-delete is scoped to this
   *  tournament (per-tournament Unassign). When null, the modal operates
   *  on the whole event (per-row Delete / Bulk Delete). */
  tournamentId: string | null;
  /** Used for the per-tournament path to find the registration id for
   *  each personId in scope. */
  registrationsInScope: ScopedRegistration[];
  onClose: () => void;
  onDeleted: (summary: { succeeded: string[]; skipped: SkippedRow[] }) => void;
}

interface Row {
  personId: string;
  displayName: string;
  loading: boolean;
  error: string | null;
  report: AssignmentReport | null;
}

export function DeleteParticipantModal({
  apiUrl,
  eventId,
  persons,
  tournamentId,
  registrationsInScope,
  onClose,
  onDeleted,
}: Props) {
  const { t } = useI18n();
  const [rows, setRows] = useState<Row[]>(() =>
    persons.map((p) => ({
      personId: p.id,
      displayName: p.displayName,
      loading: true,
      error: null,
      report: null,
    })),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      persons.map(async (p) => {
        const query = tournamentId ? `?tournamentId=${tournamentId}` : '';
        const r = await apiRequest<AssignmentReport>(
          apiUrl,
          `/api/v1/events/${eventId}/persons/${p.id}/assignments${query}`,
        );
        if (r.ok) return { personId: p.id, report: r.data, error: null };
        // It used to build "Probe failed (409)" by hand — a status code pasted
        // into a sentence, with the API's own reason thrown away.
        return {
          personId: p.id,
          report: null,
          error:
            failureMessage(r, t, t('admin.common.probeFailed')) ?? t('admin.common.probeFailed'),
        };
      }),
    ).then((results) => {
      if (cancelled) return;
      setRows((prev) =>
        prev.map((r) => {
          const result = results.find((x) => x.personId === r.personId);
          if (!result) return r;
          return { ...r, loading: false, report: result.report, error: result.error };
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [apiUrl, eventId, persons, tournamentId, t]);

  const counts = useMemo(() => {
    const ready = rows.filter((r) => !r.loading && r.report);
    const blocked = ready.filter((r) => r.report!.hasBlockingMatch);
    const clean = ready.filter((r) => !r.report!.hasBlockingMatch);
    return {
      total: rows.length,
      blocked: blocked.length,
      clean: clean.length,
      stillLoading: rows.filter((r) => r.loading).length,
      cleanRows: clean,
      blockedRows: blocked,
    };
  }, [rows]);

  async function confirm() {
    if (counts.clean === 0) return;
    setBusy(true);
    const succeeded: string[] = [];
    // Blocked rows skipped pre-flight because the assignments probe
    // already found a running/completed/forfeit match for them.
    const skipped: SkippedRow[] = counts.blockedRows.map((r) => ({
      name: r.displayName,
      reason: t('admin.common.hasActiveOrCompletedMatch'),
    }));
    for (const row of counts.cleanRows) {
      try {
        if (tournamentId) {
          // Per-tournament path: force-delete the matching registration.
          const regs = registrationsInScope.filter(
            (r) => r.personId === row.personId && r.tournamentId === tournamentId,
          );
          for (const reg of regs) {
            const r = await apiRequest(
              apiUrl,
              `/api/v1/registrations/${reg.registrationId}/force-delete`,
              { method: 'POST' },
            );
            if (!r.ok) throw new Error(backendReason(r, t));
          }
        } else {
          const r = await apiRequest(
            apiUrl,
            `/api/v1/persons/${row.personId}?force=true&eventId=${eventId}`,
            { method: 'DELETE' },
          );
          if (!r.ok) throw new Error(backendReason(r, t));
        }
        succeeded.push(row.displayName);
      } catch (err) {
        skipped.push({
          name: row.displayName,
          reason:
            err instanceof Error && err.message
              ? err.message
              : t('admin.common.serverRejectedDeletion'),
        });
      }
    }
    setBusy(false);
    onDeleted({ succeeded, skipped });
  }

  const buttonLabel =
    counts.total === 1
      ? t('admin.orgPersons.forceDeleteOne')
      : t('admin.orgPersons.forceDeleteSome', { clean: counts.clean, total: counts.total });
  const headerLabel = tournamentId
    ? t('admin.orgPersons.deleteTitleTournament')
    : counts.total === 1
      ? t('admin.orgPersons.deleteTitleOne')
      : t('admin.orgPersons.deleteTitleMany', { count: counts.total });

  return (
    <Modal
      open
      onClose={onClose}
      busy={busy}
      size="xl"
      title={headerLabel}
      description={
        tournamentId
          ? t('admin.orgPersons.deleteScopeTournament')
          : t('admin.orgPersons.deleteScopeEvent')
      }
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <p className="text-xs text-muted">
            {counts.stillLoading > 0
              ? t('admin.orgPersons.deleteLoading', { count: counts.stillLoading })
              : counts.blocked > 0
                ? t('admin.orgPersons.deleteBlocked', {
                    blocked: counts.blocked,
                    clean: counts.clean,
                  })
                : t('admin.orgPersons.deleteClean', { clean: counts.clean })}
          </p>
          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="rounded-md border border-border px-4 py-2 text-sm font-semibold text-foreground-secondary hover:bg-background disabled:opacity-50"
            >
              {t('admin.orgPersons.close')}
            </button>
            <button
              type="button"
              onClick={() => void confirm()}
              disabled={busy || counts.stillLoading > 0 || counts.clean === 0}
              className="rounded-md bg-danger px-4 py-2 text-sm font-semibold text-danger-foreground hover:bg-danger-hover disabled:opacity-50"
            >
              {busy ? t('admin.common.working') : buttonLabel}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        {rows.map((row) => (
          <PersonAssignmentCard key={row.personId} row={row} />
        ))}
      </div>
    </Modal>
  );
}

/**
 * Why the server refused a deletion, through `failureMessage`: the server's
 * own reason for a 4xx, and the archived-Event refusal in the reader's
 * language. The page greys its delete buttons from a status read when it
 * opened, and an Event archives itself, so this modal can meet that refusal.
 */
function backendReason(
  failure: ApiFailure,
  t: (key: string, vars?: Record<string, string>) => string,
): string {
  // The empty string for an aborted request, which has no message: the caller
  // falls back to its own localized sentence when the message is blank.
  return (
    personInTeamMessage(failure, t) ??
    failureMessage(failure, t, t('admin.common.serverRejectedDeletion')) ??
    ''
  );
}

/** "Seat 2 of Lyon Blades — emptied (captain) — Team Open", or her Reserve place. */
function TeamSeatLine({ seat }: { seat: TeamSeat }) {
  const { t } = useI18n();
  return (
    <li>
      {seat.position === null
        ? t('admin.orgPersons.teamReserve', { team: seat.teamName })
        : t('admin.orgPersons.teamSeat', { n: String(seat.position), team: seat.teamName })}
      {seat.captain && ` (${t('admin.orgPersons.teamCaptain')})`} {t('admin.orgPersons.separator')}{' '}
      <span className="italic">{seat.tournamentName}</span>
    </li>
  );
}

function PersonAssignmentCard({ row }: { row: Row }) {
  const { t } = useI18n();
  if (row.loading) {
    return (
      <div className="rounded-md border border-border bg-background p-3 text-sm text-muted">
        {t('admin.orgPersons.loadingName', { name: row.displayName })}
      </div>
    );
  }
  if (row.error || !row.report) {
    return (
      <div className="rounded-md border border-warning/30 bg-warning/10 p-3 text-sm text-warning">
        {row.displayName}: {row.error ?? t('admin.common.noData')}
      </div>
    );
  }
  const r = row.report;
  const blocked = r.hasBlockingMatch;
  return (
    <div
      className={[
        'rounded-md border p-3',
        blocked ? 'border-danger/30 bg-danger/10' : 'border-border bg-surface',
      ].join(' ')}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-foreground">{row.displayName}</p>
        {blocked && (
          <span className="rounded-full bg-danger/10 px-2 py-0.5 text-xs font-semibold text-danger">
            {t('admin.orgPersons.blocked')}
          </span>
        )}
      </div>

      {blocked && r.blockingMatches.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-xs text-danger">
          {r.blockingMatches.map((m) => (
            <li key={`${m.matchId}-${m.reason}`}>
              {m.reason === 'fighter'
                ? t('admin.orgPersons.fightingMatch')
                : t('admin.orgPersons.refereeingMatch')}{' '}
              <span className="font-mono">{boutName(m, t)}</span> (
              {statusLabel('match', m.status, t)})
            </li>
          ))}
        </ul>
      )}

      {(r.pools.length > 0 ||
        r.bracketSlots.length > 0 ||
        r.teamSeats.length > 0 ||
        r.matchesAsFighter.length > 0 ||
        r.matchesAsReferee.length > 0) && (
        <ul className="mt-2 list-disc pl-5 text-xs text-foreground-secondary">
          {r.teamSeats.map((seat) => (
            <TeamSeatLine key={`team-${seat.tournamentId}`} seat={seat} />
          ))}
          {r.pools.map((p) => (
            <li key={`pool-${p.poolId}`}>
              {p.poolName} {t('admin.orgPersons.poolTag')}{' '}
              <span className="italic">{p.tournamentName}</span>
            </li>
          ))}
          {r.bracketSlots.map((b) => (
            <li key={`slot-${b.slotId}`}>
              {t('admin.orgPersons.bracketSlot', { round: b.round, position: b.position })}{' '}
              <span className="italic">{b.tournamentName}</span>
            </li>
          ))}
          {r.matchesAsFighter
            .filter((m) => !r.blockingMatches.some((bm) => bm.matchId === m.matchId))
            .map((m) => (
              <li key={`f-${m.matchId}`}>
                {t('admin.orgPersons.fightingMatch')}{' '}
                <span className="font-mono">{boutName(m, t)}</span> (
                {statusLabel('match', m.status ?? '', t)})
                <TournamentAfter bout={m} separator={t('admin.orgPersons.separator')} />
              </li>
            ))}
          {r.matchesAsReferee
            .filter((m) => !r.blockingMatches.some((bm) => bm.matchId === m.matchId))
            .map((m) => (
              <li key={`r-${m.matchId}`}>
                {t('admin.orgPersons.refereeingMatch')}{' '}
                <span className="font-mono">{boutName(m, t)}</span> (
                {statusLabel('match', m.status ?? '', t)})
                <TournamentAfter bout={m} separator={t('admin.orgPersons.separator')} />
              </li>
            ))}
        </ul>
      )}

      {!blocked &&
        r.pools.length === 0 &&
        r.bracketSlots.length === 0 &&
        r.teamSeats.length === 0 &&
        r.matchesAsFighter.length === 0 &&
        r.matchesAsReferee.length === 0 && (
          <p className="mt-1 text-xs text-muted italic">
            {t('admin.orgPersons.noActiveAssignments')}
          </p>
        )}
    </div>
  );
}
