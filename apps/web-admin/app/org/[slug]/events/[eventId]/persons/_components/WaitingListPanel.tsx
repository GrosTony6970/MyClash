'use client';

import { useMemo, useState } from 'react';
import {
  DataTable,
  DataTableCell,
  DataTableHead,
  DataTableRow,
  nameOrUnknown,
  useConfirm,
  useToast,
} from '@myclash/ui';
import { formatRosterName } from '../roster-name';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { conflictReason } from '@/lib/named-refusal';

/**
 * Slice 5 of the tournament capacity + waitlist overhaul.
 *
 * Renders one table per tournament that has a waitlist. Each row
 * supports promote (skip-the-queue) and remove. Drag a row to reorder
 * the queue — the bulk reorder endpoint accepts the full ordered list
 * and rewrites positions 1..N in a single call.
 *
 * Mounted by persons/page.tsx in the new 'Waiting list' mode.
 */

interface PersonLite {
  id: string;
  givenName: string;
  familyName: string;
  clubLabel: string | null;
}

interface WaitlistRegistration {
  id: string;
  personId: string;
  tournamentId: string;
  tournamentName: string;
  waitlistPosition: number | null;
}

interface TournamentLite {
  id: string;
  name: string;
  maxWaitlist?: number | null;
}

interface Props {
  apiUrl: string;
  tournaments: TournamentLite[];
  registrations: WaitlistRegistration[];
  personById: Map<string, PersonLite>;
  onChange: () => void;
  /** The Event is archived: the server refuses a promote, a removal and a new order. */
  readOnly: boolean;
}

export function WaitingListPanel({
  apiUrl,
  tournaments,
  registrations,
  personById,
  onChange,
  readOnly,
}: Props) {
  const { t: translate } = useI18n();
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const grouped = useMemo(() => {
    const map = new Map<string, WaitlistRegistration[]>();
    for (const reg of registrations) {
      if (reg.waitlistPosition == null) continue;
      const list = map.get(reg.tournamentId) ?? [];
      list.push(reg);
      map.set(reg.tournamentId, list);
    }
    for (const list of map.values())
      list.sort((a, b) => (a.waitlistPosition ?? 0) - (b.waitlistPosition ?? 0));
    return map;
  }, [registrations]);

  /** A refused promote that means "the tournament is now full", or null. */
  function fullTournamentRefusal(failure: ApiFailure): boolean {
    return conflictReason(failure) === 'tournament_full';
  }

  async function promote(reg: WaitlistRegistration, force = false) {
    const r = await apiRequest(
      apiUrl,
      `/api/v1/registrations/${reg.id}/promote${force ? '?force=true' : ''}`,
      { method: 'POST' },
    );
    if (!r.ok) {
      // `reason` was read off the TOP of the 409 body and the API never puts it
      // there: `buildDetails` in the exception filter moves every extra key
      // under `details`. So this branch could not fire — the "tournament is
      // full, promote anyway?" confirmation never appeared, and promoting the
      // next fighter into a full tournament just said "Could not promote."
      if (fullTournamentRefusal(r)) {
        if (
          await confirm({
            confirmLabel: translate('actions.confirm'),
            cancelLabel: translate('actions.cancel'),
            title: translate('admin.orgPersons.confirmWaitlistPromoteFull'),
          })
        ) {
          return promote(reg, true);
        }
        return;
      }
      const message = failureMessage(r, translate, translate('admin.common.promoteFailed'));
      if (message) toast.error(message);
      return;
    }
    toast.success(translate('admin.orgPersons.toastWaitlistPromoted'));
    onChange();
  }

  async function remove(reg: WaitlistRegistration) {
    if (
      !(await confirm({
        confirmLabel: translate('actions.confirm'),
        cancelLabel: translate('actions.cancel'),
        title: translate('admin.orgPersons.confirmWaitlistRemove'),
        danger: true,
      }))
    )
      return;
    const r = await apiRequest(apiUrl, `/api/v1/registrations/${reg.id}`, { method: 'DELETE' });
    if (!r.ok) {
      const message = failureMessage(r, translate, translate('admin.common.removeFailed'));
      if (message) toast.error(message);
      return;
    }
    toast.success(translate('admin.orgPersons.toastWaitlistRemoved'));
    onChange();
  }

  async function reorder(tournamentId: string, orderedRegistrationIds: string[]) {
    const r = await apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}/waitlist/reorder`, {
      method: 'PATCH',
      body: { orderedRegistrationIds },
    });
    if (!r.ok) {
      const message = failureMessage(r, translate, translate('admin.common.reorderFailed'));
      if (message) toast.error(message);
    }
    // A refused reorder too: the server writes the places one by one, and may have stopped half-way.
    onChange();
  }

  if (tournaments.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted">
        {translate('admin.orgPersons.noTournamentsYet')}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {tournaments.map((t) => {
        const rows = grouped.get(t.id) ?? [];
        const max = t.maxWaitlist ?? null;
        return (
          <section key={t.id} className="rounded-lg border border-border bg-surface p-4">
            <header className="mb-3 flex items-baseline justify-between">
              <h3 className="font-display font-semibold text-lg sm:text-xl text-foreground">
                {translate('admin.orgPersons.waitingListHeader', {
                  name: t.name,
                  count: rows.length,
                  max: max ?? '∞',
                })}
              </h3>
            </header>
            {rows.length === 0 ? (
              <p className="text-sm italic text-muted">
                {translate('admin.orgPersons.noOneWaiting')}
              </p>
            ) : (
              <WaitingListTable
                rows={rows}
                personById={personById}
                onPromote={(reg) => void promote(reg)}
                onRemove={(reg) => void remove(reg)}
                onReorder={(orderedIds) => void reorder(t.id, orderedIds)}
                readOnly={readOnly}
              />
            )}
          </section>
        );
      })}
      {confirmDialog}
    </div>
  );
}

function WaitingListTable({
  rows,
  personById,
  onPromote,
  onRemove,
  onReorder,
  readOnly,
}: {
  rows: WaitlistRegistration[];
  personById: Map<string, PersonLite>;
  onPromote: (reg: WaitlistRegistration) => void;
  onRemove: (reg: WaitlistRegistration) => void;
  onReorder: (orderedRegistrationIds: string[]) => void;
  readOnly: boolean;
}) {
  const { t } = useI18n();
  const [dragId, setDragId] = useState<string | null>(null);

  function handleDrop(targetReg: WaitlistRegistration) {
    if (!dragId || dragId === targetReg.id) {
      setDragId(null);
      return;
    }
    const fromIdx = rows.findIndex((r) => r.id === dragId);
    const toIdx = rows.findIndex((r) => r.id === targetReg.id);
    if (fromIdx < 0 || toIdx < 0) {
      setDragId(null);
      return;
    }
    const reordered = [...rows];
    const [moved] = reordered.splice(fromIdx, 1);
    if (moved) reordered.splice(toIdx, 0, moved);
    setDragId(null);
    onReorder(reordered.map((r) => r.id));
  }

  return (
    <DataTable>
      <DataTableHead>
        <DataTableCell as="th" scope="col" className="w-12">
          {t('admin.orgPersons.colPos')}
        </DataTableCell>
        <DataTableCell as="th" scope="col">
          {t('admin.orgPersons.colName')}
        </DataTableCell>
        <DataTableCell as="th" scope="col">
          {t('admin.orgPersons.colClub')}
        </DataTableCell>
        <DataTableCell as="th" scope="col" className="text-right">
          {t('admin.orgPersons.colActions')}
        </DataTableCell>
      </DataTableHead>
      <tbody>
        {rows.map((reg) => {
          const person = personById.get(reg.personId);
          const dragging = dragId === reg.id;
          return (
            <DataTableRow
              key={reg.id}
              draggable={!readOnly}
              onDragStart={() => setDragId(reg.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDrop(reg)}
              className={dragging ? 'opacity-40' : ''}
            >
              <DataTableCell className="text-foreground-secondary cursor-grab">
                <span className="mr-1 text-muted" aria-hidden="true">
                  ⋮⋮
                </span>
                {reg.waitlistPosition}
              </DataTableCell>
              <DataTableCell className="font-medium text-foreground">
                {nameOrUnknown(
                  person
                    ? formatRosterName({
                        familyName: person.familyName,
                        givenName: person.givenName,
                      })
                    : null,
                  'fighter',
                  t,
                )}
              </DataTableCell>
              <DataTableCell className="text-foreground-secondary">
                {person?.clubLabel ?? '—'}
              </DataTableCell>
              <DataTableCell className="text-right">
                <button
                  type="button"
                  onClick={() => onPromote(reg)}
                  disabled={readOnly}
                  className="mr-2 text-xs font-semibold text-success hover:text-success-hover disabled:opacity-50"
                >
                  {t('admin.orgPersons.promote')}
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(reg)}
                  disabled={readOnly}
                  className="text-xs text-danger hover:text-danger-hover disabled:opacity-50"
                >
                  {t('admin.orgPersons.remove')}
                </button>
              </DataTableCell>
            </DataTableRow>
          );
        })}
      </tbody>
    </DataTable>
  );
}
