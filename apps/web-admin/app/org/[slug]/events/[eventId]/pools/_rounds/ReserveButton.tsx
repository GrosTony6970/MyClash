'use client';

import { useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { ConfirmDialog, useToast } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { refusalSentence } from './round-actions';

const apiUrl = getPublicApiUrl();

/** `GET /pools/:id/members/:entrantId/reserve` (0316). */
interface ReserveAnswer {
  reserve: { entrantId: string; name: string; place: number } | null;
  why: 'ok' | 'round_over' | 'started' | 'forfeit_recorded' | 'nobody_left';
}

const WAITS: Record<Exclude<ReserveAnswer['why'], 'ok'>, string> = {
  round_over: 'organizer.pools.rounds.replaceRoundOver',
  started: 'organizer.pools.rounds.replaceStarted',
  forfeit_recorded: 'organizer.pools.rounds.replaceForfeit',
  nobody_left: 'organizer.pools.rounds.replaceNobody',
};

/**
 * "Replace" on a seat of a drawn pool round 2 or 3 (S2 part 2, Task 16; spec "A reserve"). Its
 * click reads who would take the seat, and the confirm names the reserve and their place before
 * the click that replaces; a seat that may not change says why instead. The write is the API's
 * one (`replace_pool_seat`): a reserve taken meanwhile, or a bout started, is its refusal.
 */
export function ReserveButton({
  poolId,
  entrantId,
  name,
  disabled,
  onChanged,
}: {
  poolId: string;
  entrantId: string;
  name: string;
  disabled: boolean;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const { answer, setAnswer, busy, ask, replace } = useReserve(poolId, entrantId, name, onChanged);

  const reserve = answer?.reserve ?? null;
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
        description={
          reserve
            ? t('organizer.pools.rounds.replaceBody', {
                reserve: reserve.name,
                place: reserve.place,
                name,
              })
            : ''
        }
        confirmLabel={t('organizer.pools.rounds.replace')}
        cancelLabel={t('actions.cancel')}
        busy={busy}
        onCancel={() => setAnswer(null)}
        onConfirm={() => reserve && void replace(reserve)}
      />
    </>
  );
}

/** Who would take the seat, and the write that gives it to them. */
function useReserve(poolId: string, entrantId: string, name: string, onChanged: () => void) {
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
      const message = refusalSentence(r, t, t('admin.common.saveFailed'));
      if (message) toast.error(message);
      return;
    }
    if (r.data.why === 'ok') return setAnswer(r.data);
    toast.error(t(WAITS[r.data.why], { name }));
  }

  async function replace(reserve: NonNullable<ReserveAnswer['reserve']>) {
    setBusy(true);
    const r = await apiRequest(apiUrl, `${path}/replace`, {
      method: 'POST',
      body: { reserveId: reserve.entrantId },
    });
    setBusy(false);
    setAnswer(null);
    if (r.ok) {
      toast.success(t('organizer.pools.rounds.replaced', { reserve: reserve.name }));
      return onChanged();
    }
    const message = refusalSentence(r, t, t('admin.common.saveFailed'));
    if (message) toast.error(message);
  }

  return { answer, setAnswer, busy, ask, replace };
}
