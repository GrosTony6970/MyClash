'use client';

import { useState } from 'react';
import { Modal } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { LossOutcome } from '../hooks/useDuelLost';

/** The Confirm's sentence, by what the loss does to the series (`lossOutcomeOf`). */
const CONFIRM_KEY: Record<LossOutcome, string> = {
  goesOn: 'pad.duel.lostConfirm',
  ends: 'pad.duel.lostConfirmEnds',
  extra: 'pad.duel.lostConfirmExtra',
};

/**
 * "Duel lost" for one team (slice 6, rulings 1243, 1310; call 40): its Fighter is hurt, or does not
 * come back, in the running duel. Shown on every team side of a series of duels, named or not (a
 * nameless team's Fighter 3 may not come either), under the team's on-piste line and its "Wrong
 * Fighter"; live as that button is
 * (`fighterButtonLive`: at a halt of a running duel, never at the break after it). Its name says
 * the team: two of them sit on the screen. It asks a Confirm that names the team and the duel, and
 * says whether the bout goes on or ends (`outcome`; the extra duel by its name); Confirm runs
 * `onConfirm` (`useDuelLost`' `loseAtHalt`: one "End round" naming the team that lost); Cancel
 * does nothing.
 */
export function DuelLostButton({
  teamName,
  duel,
  outcome,
  live,
  onConfirm,
}: {
  teamName: string;
  /** The running duel. */
  duel: number;
  /** What the loss does to the series (`lossOutcomeOf`): the Confirm says it. */
  outcome: LossOutcome;
  live: boolean;
  onConfirm: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const close = () => setAsking(false);
  const confirm = () => {
    close();
    void onConfirm();
  };
  return (
    <div className="flex flex-col items-center">
      <button
        type="button"
        data-testid="duel-lost"
        disabled={!live}
        aria-label={t('pad.duel.lostFor', { team: teamName })}
        onClick={() => setAsking(true)}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground hover:bg-border disabled:opacity-40 touch-manipulation"
      >
        {t('pad.duel.lost')}
      </button>
      <Modal
        open={asking}
        onClose={close}
        title={t('pad.duel.lostFor', { team: teamName })}
        footer={<LossFooter onCancel={close} onConfirm={confirm} />}
      >
        <p className="text-base text-foreground">
          {t(CONFIRM_KEY[outcome], { team: teamName, n: duel })}
        </p>
      </Modal>
    </div>
  );
}

/** Cancel first, as on the pad's other questions; then Confirm, in the danger colour: a loss. */
function LossFooter({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <button
        type="button"
        onClick={onCancel}
        className="min-h-[44px] rounded-lg border-2 border-border bg-surface px-4 py-2 text-sm font-bold text-foreground-secondary hover:bg-border"
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        data-testid="duel-lost-confirm"
        onClick={onConfirm}
        className="min-h-[44px] rounded-lg bg-danger px-4 py-2 text-sm font-bold text-danger-foreground hover:bg-danger-hover"
      >
        {t('pad.whoStarts.confirm')}
      </button>
    </>
  );
}
