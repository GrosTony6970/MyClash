'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { ConfirmDialog, useToast } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { refusalSentence } from './round-actions';

const apiUrl = getPublicApiUrl();

/** `GET /pools/:id/members/:entrantId/reserve` (0316; the move-up, 0321). */
interface ReserveAnswer {
  reserve: { entrantId: string; name: string; place: number } | null;
  /** An Upper seat (S2 part 3, decision 59): this Lower Fighter moves up, `reserve` takes hers. */
  moveUp: { entrantId: string; name: string; poolName: string } | null;
  why: 'ok' | 'round_over' | 'started' | 'forfeit_recorded' | 'nobody_left';
}

const WAITS: Record<Exclude<ReserveAnswer['why'], 'ok'>, string> = {
  round_over: 'organizer.pools.rounds.replaceRoundOver',
  started: 'organizer.pools.rounds.replaceStarted',
  forfeit_recorded: 'organizer.pools.rounds.replaceForfeit',
  nobody_left: 'organizer.pools.rounds.replaceNobody',
};
/** A team Tournament's twins (slice 6 part 2): its out entrant is taken out on the Teams page. */
const TEAM_WAITS: Partial<typeof WAITS> = {
  forfeit_recorded: 'organizer.pools.rounds.replaceForfeitTeams',
};

/**
 * "Replace" on a seat of a drawn pool round 2 or 3 (S2 part 2, Task 16; spec "A reserve"). Its
 * click reads who would take the seat, and the confirm names the reserve and their place before
 * the click that replaces; a seat that may not change says why instead. An Upper seat of a round
 * with levels names the Lower Fighter who moves up and the reserve who takes her seat (S2 part 3).
 * The write is the API's one (`replace_pool_seat`, `move_up_pool_seat`): a reserve taken meanwhile,
 * or a bout started, is its refusal.
 */
export function ReserveButton({
  poolId,
  entrantId,
  name,
  team,
  disabled,
  said,
  onChanged,
}: ReserveSeat & {
  disabled: boolean;
  /** A message, named when the page shows another round by now (`useShownView`). */
  said: (message: string) => string;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const { answer, setAnswer, busy, ask, replace } = useReserve(
    { poolId, entrantId, name, team },
    said,
    onChanged,
  );

  const reserve = answer?.reserve ?? null;
  const moveUp = answer?.moveUp ?? null;
  return (
    <>
      <button
        type="button"
        onClick={() => void ask()}
        disabled={disabled || busy}
        className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent/10 disabled:opacity-40"
      >
        {t('organizer.pools.rounds.replace')}
      </button>
      <ConfirmDialog
        open={reserve !== null}
        title={t('organizer.pools.rounds.replaceTitle', { name })}
        description={replaceWords(t, name, reserve, moveUp)}
        confirmLabel={t('organizer.pools.rounds.replace')}
        cancelLabel={t('actions.cancel')}
        busy={busy}
        onCancel={() => setAnswer(null)}
        onConfirm={() => reserve && void replace(reserve, moveUp)}
      />
    </>
  );
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** What the confirm says: who takes the seat, and with a move-up who takes hers. */
function replaceWords(
  t: Translate,
  name: string,
  reserve: ReserveAnswer['reserve'],
  moveUp: ReserveAnswer['moveUp'],
): string {
  if (!reserve) return '';
  const values = { reserve: reserve.name, place: reserve.place, name };
  return moveUp
    ? t('organizer.pools.rounds.replaceMoveUpBody', {
        ...values,
        up: moveUp.name,
        upPool: moveUp.poolName,
      })
    : t('organizer.pools.rounds.replaceBody', values);
}

/** What the toast says once the seat changed: who took it, and with a move-up who moved up. */
function replacedWords(
  t: Translate,
  reserve: NonNullable<ReserveAnswer['reserve']>,
  moveUp: ReserveAnswer['moveUp'],
): string {
  return moveUp
    ? t('organizer.pools.rounds.replacedMoveUp', { up: moveUp.name, reserve: reserve.name })
    : t('organizer.pools.rounds.replaced', { reserve: reserve.name });
}

/** The seat "Replace" is on. */
interface ReserveSeat {
  poolId: string;
  entrantId: string;
  name: string;
  /** A team Tournament (slice 6 part 2): what waits, and a refusal that names a Fighter, are said of a team. */
  team: boolean;
}

/** Who would take the seat, and the write that gives it to them. */
function useReserve(seat: ReserveSeat, said: (message: string) => string, onChanged: () => void) {
  const { poolId, entrantId, name, team } = seat;
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState<ReserveAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const path = `/api/v1/pools/${poolId}/members/${entrantId}`;

  async function ask() {
    setBusy(true);
    const r = await apiRequest<ReserveAnswer>(apiUrl, `${path}/reserve`);
    setBusy(false);
    if (!r.ok) {
      const message = refusalSentence(r, t, t('admin.common.saveFailed'), team);
      if (message) toast.error(said(message));
      return;
    }
    if (r.data.why === 'ok') return setAnswer(r.data);
    const why = r.data.why;
    toast.error(said(t((team ? TEAM_WAITS[why] : undefined) ?? WAITS[why], { name })));
  }

  async function replace(
    reserve: NonNullable<ReserveAnswer['reserve']>,
    moveUp: ReserveAnswer['moveUp'],
  ) {
    setBusy(true);
    const r = await apiRequest(apiUrl, `${path}/replace`, {
      method: 'POST',
      body: { reserveId: reserve.entrantId, ...(moveUp ? { upId: moveUp.entrantId } : {}) },
    });
    setBusy(false);
    setAnswer(null);
    if (r.ok) {
      toast.success(said(replacedWords(t, reserve, moveUp)));
      return onChanged();
    }
    const message = refusalSentence(r, t, t('admin.common.saveFailed'), team);
    if (message) toast.error(said(message));
  }

  return { answer, setAnswer, busy, ask, replace };
}
