'use client';

/**
 * Referee assignment for the Swiss phase.
 *
 * The assignable unit is a (round × piste): the consecutive bouts of one round
 * on one piste, which is genuinely pool-shaped — one crew, one piste,
 * back-to-back bouts — so the rest / no-back-to-back constraints stay
 * meaningful. The backend emits those units on the same board the pool and
 * bracket tabs read, so this is a filter and a grouping, not a second engine.
 *
 * Bulk clear is per ROUND, not per unit: an organiser redoing a round's crew
 * means the whole round, and clearing one piste at a time invites leaving half
 * of it staffed.
 *
 * Under each round, its bouts one by one (`RoundBouts`): the place where the
 * referee of one bout is corrected, once it was fought.
 */

import { useI18n } from '@myclash/next-i18n/client';
import { useMemo, useState } from 'react';
import { ConfirmDialog, useToast } from '@myclash/ui';
import { PoolSlotCard } from '../../referees/_components/PoolSlotCard';
import { BoardCandidatePicker } from '../../referees/_components/BoardCandidatePicker';
import {
  useAssignmentBoard,
  type AssignmentBoardPool,
  type AssignmentBoardRoleSlot,
} from '../../referees/_components/useAssignmentBoard';
import { UncheckedInstructorsNotice } from '@/components/UncheckedFightersNotice';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { assignFailureText, takenOffNote, type TakenOff } from '@/lib/referee-reasons';
import { RoundBouts } from '../_components/RoundBouts';
import type { UseSwissAdmin } from '../useSwissAdmin';

export function RefereesTab({
  eventId,
  tournamentId,
  swiss,
  isReadOnly,
}: {
  eventId: string;
  tournamentId: string;
  /** The page's own read of the phase: what each bout is. */
  swiss: Pick<UseSwissAdmin, 'view' | 'nameOf'>;
  isReadOnly: boolean;
}) {
  const { t } = useI18n();

  const toast = useToast();
  const {
    board,
    allBoardPools,
    loading,
    busy,
    error,
    note,
    skillNameById,
    skillColorById,
    liceNameById,
    reload,
    manualAssign,
    unassign,
  } = useAssignmentBoard(eventId, {
    loadFailed: t('organizer.swiss.referees.loadFailed'),
    mutationFailed: t('organizer.swiss.referees.assignFailed'),
  });
  const [picker, setPicker] = useState<{
    pool: AssignmentBoardPool;
    slot: AssignmentBoardRoleSlot;
  } | null>(null);
  const [pendingClear, setPendingClear] = useState<{ roundId: string; round: number } | null>(null);
  const [clearing, setClearing] = useState(false);

  /** A POSITIVE filter — pool and bracket units share this payload. */
  const rounds = useMemo(() => {
    const units = allBoardPools.filter(
      (pool) => pool.tournamentId === tournamentId && pool.kind === 'swiss',
    );
    const byRound = new Map<number, { roundId: string | null; units: AssignmentBoardPool[] }>();
    for (const unit of units) {
      const number = unit.swissRound ?? 0;
      const entry = byRound.get(number);
      if (entry) entry.units.push(unit);
      else byRound.set(number, { roundId: unit.swissRoundId ?? null, units: [unit] });
    }
    return [...byRound.entries()].sort((a, b) => a[0] - b[0]);
  }, [allBoardPools, tournamentId]);

  async function clearRound(roundId: string) {
    setClearing(true);
    try {
      const r = await apiRequest<TakenOff>(
        getPublicApiUrl(),
        `/api/v1/swiss-rounds/${roundId}/referee-assignments`,
        { method: 'DELETE' },
      );
      if (!r.ok) {
        const message = assignFailureText(t, r, t('organizer.swiss.referees.clearFailed'));
        if (message) toast.error(message);
        return;
      }
      toast.success(takenOffNote(t, r.data) ?? t('organizer.swiss.referees.cleared'));
      await reload();
    } finally {
      setClearing(false);
      setPendingClear(null);
    }
  }

  if (loading && !board) {
    return <p className="text-sm text-muted">{t('organizer.swiss.referees.loading')}</p>;
  }
  if (!board && error) return <ReadFailed message={error} onRetry={() => void reload()} />;
  if (!board || rounds.length === 0) {
    return (
      <div className="rounded-lg border-2 border-dashed border-border p-8 text-center">
        <p className="text-sm text-muted">{t('organizer.swiss.referees.empty')}</p>
      </div>
    );
  }

  const readOnly = isReadOnly || board.locked;

  return (
    <section className="space-y-6">
      {error && (
        <div className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </div>
      )}
      <UncheckedInstructorsNotice names={board.uncheckedInstructors} />
      {note && (
        <p role="status" className="text-sm text-muted">
          {note}
        </p>
      )}

      {rounds.map(([number, group]) => (
        <section key={number} className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
              {t('organizer.swiss.referees.roundTitle', { round: number })}
            </h3>
            {group.roundId && !readOnly && !group.units.every((unit) => unit.everyBoutStarted) && (
              <button
                type="button"
                disabled={clearing}
                onClick={() => setPendingClear({ roundId: group.roundId!, round: number })}
                className="rounded border border-danger/40 px-2.5 py-1 text-xs font-semibold text-danger hover:bg-danger/10 disabled:opacity-40"
              >
                {t('organizer.swiss.referees.clearRound')}
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.units.map((unit) => (
              <PoolSlotCard
                timeZone={board.timeZone}
                key={unit.id}
                pool={unit}
                liceName={unit.liceId ? (liceNameById.get(unit.liceId) ?? null) : null}
                isReadOnly={readOnly}
                busy={busy}
                skillNameById={skillNameById}
                skillColorById={skillColorById}
                onAssignClick={(slot) => setPicker({ pool: unit, slot })}
                onUnassign={(assignmentId) => void unassign(assignmentId)}
              />
            ))}
          </div>
          {swiss.view?.rounds
            .filter((round) => round.roundNumber === number)
            .map((round) => (
              <RoundBouts
                key={round.id}
                round={round}
                units={group.units}
                nameOf={swiss.nameOf}
                candidates={board.candidates}
                skillNameById={skillNameById}
                isReadOnly={isReadOnly}
                locked={board.locked}
                reload={reload}
              />
            ))}
        </section>
      ))}

      {picker && (
        <BoardCandidatePicker
          target={picker}
          manualAssign={manualAssign}
          busy={busy}
          skillNameById={skillNameById}
          onClose={() => setPicker(null)}
        />
      )}

      <ConfirmDialog
        cancelLabel={t('actions.cancel')}
        open={pendingClear !== null}
        title={t('organizer.swiss.referees.clearTitle', { round: pendingClear?.round ?? 0 })}
        description={t('organizer.swiss.referees.clearBody')}
        confirmLabel={t('organizer.swiss.referees.clearConfirm')}
        danger
        busy={clearing}
        onCancel={() => setPendingClear(null)}
        onConfirm={() => {
          if (pendingClear) void clearRound(pendingClear.roundId);
        }}
      />
    </section>
  );
}
