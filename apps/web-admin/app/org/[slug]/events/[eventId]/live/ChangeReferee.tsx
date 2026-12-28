'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button, Modal, nameOrUnknown } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';
import { UncheckedFightersNotice } from '@/components/UncheckedFightersNotice';
import { slotRoleName } from '@/lib/referee-role-name';
import { BoardCandidatePicker } from '../referees/_components/BoardCandidatePicker';
import type { AssignPick } from '../referees/_components/assign-referee';
import {
  useAssignmentBoard,
  type AssignmentBoardPool,
  type AssignmentBoardRoleSlot,
  type UseAssignmentBoard,
} from '../referees/_components/useAssignmentBoard';
import { changeWhileLocked } from './change-while-locked';

interface Props {
  matchId: string;
  slug: string;
  eventId: string;
  readOnly: boolean;
  /** The crew changed: the board reads its rows again. */
  onChanged: () => void;
}

/** "Change a referee" on a piste's row (UX U4): the crew of its bout, and who is free now. */
export function ChangeReferee(props: Props) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="self-start"
        disabled={props.readOnly}
        onClick={() => setOpen(true)}
      >
        {t('organizer.changeReferee.button')}
      </Button>
      {open && <ChangeWindow {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Which unit of the referee board the bout is in: its Pool by id, any other unit by its bouts. */
function unitOf(units: readonly AssignmentBoardPool[], matchId: string, poolId: string | null) {
  return units.find((unit) => unit.id === poolId || unit.matchIds?.includes(matchId)) ?? null;
}

/** The bout's Pool: the Live board's row names it, and holds no id. Undefined until it is read. */
function usePoolId(matchId: string) {
  const { t } = useI18n();
  const [poolId, setPoolId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<{ pool_id?: string | null }>(getPublicApiUrl(), `/api/v1/matches/${matchId}`, {
      signal: controller.signal,
    }).then((r) => {
      if (r.ok) setPoolId(r.data.pool_id ?? null);
      setError(r.ok ? null : failureMessage(r, t, t('organizer.matchDetail.boutUnread')));
    });
    return () => controller.abort();
  }, [matchId, t, attempt]);
  return { poolId, error, retry: () => setAttempt((n) => n + 1) };
}

/** The crew of the bout, and one change of it, through the lock when there is one. */
function useCrewChange({ matchId, eventId, onChanged }: Props) {
  const { t } = useI18n();
  const crews = useAssignmentBoard(eventId, {
    loadFailed: t('organizer.poolsPage.refereesLoadFailed'),
    mutationFailed: t('organizer.poolsPage.refereesAssignFailed'),
  });
  const pool = usePoolId(matchId);
  const [lockNote, setLockNote] = useState<string | null>(null);
  const { board, allBoardPools } = crews;

  async function assign(pick: AssignPick) {
    const change = () => crews.manualAssign(pick);
    const { answer, lockNote: note } = board?.locked
      ? await changeWhileLocked(eventId, change, t)
      : { answer: await change(), lockNote: null };
    setLockNote(note);
    if (answer.assigned) onChanged();
    // The board as the lock left it.
    if (board?.locked) await crews.reload();
    return answer;
  }

  const error = pool.error ?? (board ? null : crews.error);
  return {
    crews,
    assign,
    lockNote,
    error,
    loading: !error && (!board || pool.poolId === undefined),
    unit: pool.poolId === undefined ? null : unitOf(allBoardPools, matchId, pool.poolId),
    retry: () => {
      pool.retry();
      void crews.reload();
    },
  };
}

function ChangeWindow(props: Props & { onClose: () => void }) {
  const { t } = useI18n();
  const { crews, assign, lockNote, error, loading, unit, retry } = useCrewChange(props);
  const [slot, setSlot] = useState<AssignmentBoardRoleSlot | null>(null);
  // One window at a time: the list of who may take the place stands for the crew's.
  if (slot && unit) {
    return (
      <BoardCandidatePicker
        target={{ pool: unit, slot }}
        manualAssign={assign}
        busy={crews.busy}
        skillNameById={crews.skillNameById}
        onClose={() => setSlot(null)}
      />
    );
  }
  return (
    <Modal
      open
      onClose={props.onClose}
      size="sm"
      title={t('organizer.changeReferee.title', { unit: unit?.name ?? '' })}
      description={unit?.tournamentName}
      footer={
        <Button type="button" variant="outline" onClick={props.onClose}>
          {t('actions.close')}
        </Button>
      }
    >
      {error && <ReadFailed message={error} onRetry={retry} />}
      {loading && <p className="text-sm text-muted">{t('common.loading')}</p>}
      {lockNote && <LockNote note={lockNote} slug={props.slug} eventId={props.eventId} />}
      {!error && !loading && <Crew unit={unit} crews={crews} onPick={setSlot} />}
    </Modal>
  );
}

/** What the lock did not do, with the page where it is done. */
function LockNote({ note, slug, eventId }: { note: string; slug: string; eventId: string }) {
  const { t } = useI18n();
  return (
    <p role="alert" className="mb-3 text-sm font-medium text-warning">
      {note}{' '}
      <Link href={`/org/${slug}/events/${eventId}/referees#assignments`} className="underline">
        {t('organizer.changeReferee.openReferees')}
      </Link>
    </p>
  );
}

/** The places of the crew, who holds each, and the button that opens the list of who may take it. */
function Crew({
  unit,
  crews,
  onPick,
}: {
  unit: AssignmentBoardPool | null;
  crews: UseAssignmentBoard;
  onPick: (slot: AssignmentBoardRoleSlot) => void;
}) {
  const { t } = useI18n();
  if (!unit) return <p className="text-sm text-muted">{t('organizer.changeReferee.noCrew')}</p>;
  return (
    <div className="space-y-3">
      {crews.board?.locked && (
        <p className="text-sm text-foreground-secondary">{t('organizer.changeReferee.locked')}</p>
      )}
      {unit.uncheckedFighters && <UncheckedFightersNotice compact />}
      <ul className="divide-y divide-border rounded-md border border-border">
        {unit.roleSlots.map((slot) => (
          <li key={slot.slotIndex} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block text-xs text-muted">
                {slotRoleName(slot, t, crews.skillNameById)}
              </span>
              <span className="font-medium text-foreground">
                {slot.holders.map((h) => nameOrUnknown(h.displayName, 'referee', t)).join(', ') ||
                  t('organizer.changeReferee.empty')}
              </span>
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={crews.busy || unit.everyBoutStarted}
              onClick={() => onPick(slot)}
            >
              {slot.holders.length > 0
                ? t('organizer.changeReferee.replace')
                : t('organizer.changeReferee.choose')}
            </Button>
          </li>
        ))}
      </ul>
      {unit.everyBoutStarted && (
        <p className="text-sm text-muted">{t('organizer.changeReferee.allStarted')}</p>
      )}
    </div>
  );
}
